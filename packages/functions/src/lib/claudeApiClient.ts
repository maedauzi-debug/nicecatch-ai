/**
 * Claude API接続（第3次PoC指示書3・5節）。
 *
 * 【この実装の位置づけ】NiceCatch本体はAIプロバイダに依存しない設計
 * （`AiAnalyzer`インターフェース、job03RegisterCandidates.ts）に既になっている。
 * 本ファイルはこのインターフェースに対する新しい実装を1つ追加するだけであり、
 * 既存の`azureOpenAiClient.ts`・`job03RegisterCandidates.ts`の構造は一切変更しない
 * （指示書3節：大規模なアーキテクチャ変更・過剰なリファクタリングの禁止）。
 *
 * 【将来のプロバイダ差し替えに備えた設計】`azureOpenAiClient.ts`と同様、
 * 設定（エンドポイント・キー・モデル名）を呼び出し側から注入する形にしており、
 * NiceCatch → LLM Provider抽象 → Claude/Azure OpenAI/その他 という構造を
 * 崩さない。ただし今回のPoCの範囲では、共通の抽象インターフェースを
 * 新設する大掛かりな作業までは行わない（AiAnalyzerが既にその役割を担っている）。
 *
 * 【APIキーの扱い】環境変数からのみ読み取る。ハードコード・推測・生成は行わない。
 * 環境変数が存在しない場合、この関数は呼び出し時にエラーを返す
 * （呼び出し元でAPIキー未設定を検知できるようにする）。
 */
import { buildSystemPrompt, buildUserPrompt, AI_OUTPUT_JSON_SCHEMA } from "./aiPrompt";
import type { PromptCustomization } from "./aiPrompt";
import type { RawAiOutput } from "./aiOutputValidator";

export interface ClaudeApiConfig {
  apiKey: string;
  /** 使用するモデル。既定は claude-sonnet-4-6 相当（呼び出し側で明示することを推奨） */
  model: string;
  timeoutMs?: number;
  maxRetries?: number;
  promptCustomization?: PromptCustomization;
}

export type ClaudeAnalyzeResult =
  | { ok: true; output: RawAiOutput; usage?: { inputTokens: number; outputTokens: number } }
  | { ok: false; reason: string; kind: "api_error" | "parse_error" | "timeout" };

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;
const ANTHROPIC_API_VERSION = "2023-06-01";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 【一時的な調査用】ネットワーク例外のreasonに、原因（err.cause）の要約を付ける。
 *
 * Node.jsのfetchは、ネットワーク・TLSの失敗を message="fetch failed" のみで投げ、
 * 実際の原因（名前解決・接続タイムアウト・証明書エラー等）はerr.causeに入れる。
 * message だけでは原因が区別できないため、原因の種別を表す項目に限って出力する。
 * 【注意】JSON.stringify(err.cause) は、Errorのmessage/stackが列挙可能でないため
 * "{}" になり原因が読み取れない。そのため、名前付きの項目を個別に取り出している。
 * リクエストのヘッダー（APIキーを含む）は出力しない。原因の特定後、恒久化または削除を検討する。
 */
function describeErrorCause(err: unknown): string {
  if (!(err instanceof Error) || err.cause === undefined || err.cause === null) return "";
  const cause = err.cause;
  if (typeof cause !== "object") return ` (cause: ${String(cause).slice(0, 200)})`;

  const c = cause as Record<string, unknown>;
  const parts = (["name", "code", "syscall", "hostname", "message"] as const)
    .filter((key) => typeof c[key] === "string" || typeof c[key] === "number")
    .map((key) => `${key}=${String(c[key])}`);
  return parts.length > 0 ? ` (cause: ${parts.join(", ").slice(0, 300)})` : "";
}

/**
 * 環境変数からClaude APIキーを読み取る。存在しなければundefinedを返す
 * （推測・生成は一切行わない）。
 */
export function getClaudeApiKeyFromEnv(): string | undefined {
  const key = process.env.ANTHROPIC_API_KEY;
  return key && key.trim().length > 0 ? key : undefined;
}

/**
 * NiceCatchのAI出力スキーマ（aiPrompt.tsのAI_OUTPUT_JSON_SCHEMA）を
 * Claude APIのtool定義として再利用する。Structured Outputsの代わりに、
 * Claude APIのtool use機能でスキーマを強制する。
 *
 * 【重要：独自定義ではなく共通スキーマを再利用する理由】
 * 当初はここに独自のスキーマ（categoriesを単なるstring[]とする等）を
 * 定義していたが、Azure OpenAI側が使うAI_OUTPUT_JSON_SCHEMA
 * （categoriesにCONTRIBUTION_CATEGORIESのenum制約あり）と食い違っており、
 * 「実装と仕様の不一致」の点検で発見した。categoriesのenum制約が
 * Claude側では欠落していたため、AIが統制語彙外のカテゴリを生成しても
 * API側では弾かれず、aiOutputValidator.ts（二重防御の2層目）にのみ
 * 依存する状態になっていた。共通スキーマを再利用することでこのズレを
 * 構造的に防ぐ（今後どちらかのスキーマだけを変更しても自動的に揃う）。
 */
function buildToolDefinition() {
  return {
    name: "submit_candidate_analysis",
    description: "NiceCatchの候補分析結果を提出する",
    input_schema: {
      type: "object",
      properties: AI_OUTPUT_JSON_SCHEMA.properties,
      required: AI_OUTPUT_JSON_SCHEMA.required,
    },
  };
}

/**
 * Claude APIを呼び出して候補の分析結果を得る。
 *
 * 戻り値がok: trueでも、内容の妥当性は保証されない。呼び出し側は必ず
 * aiOutputValidator.validateAiOutput() を通してから永続化すること
 * （evidenceTextの本文実在チェックを含む）。
 */
export async function analyzeCandidateWithClaude(
  config: ClaudeApiConfig,
  params: { actorDisplayName: string; sourceText: string },
): Promise<ClaudeAnalyzeResult> {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;

  const body = {
    model: config.model,
    max_tokens: 1024,
    temperature: 0.2,
    system: buildSystemPrompt(config.promptCustomization ?? {}),
    messages: [{ role: "user", content: buildUserPrompt(params) }],
    tools: [buildToolDefinition()],
    tool_choice: { type: "tool", name: "submit_candidate_analysis" },
  };

  let attempt = 0;
  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": config.apiKey,
          "anthropic-version": ANTHROPIC_API_VERSION,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const waitMs =
          Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2 ** attempt * 1000;
        await sleep(waitMs);
        attempt += 1;
        continue;
      }

      if (!response.ok) {
        const errorBody = await response.text();
        return {
          ok: false,
          kind: "api_error",
          reason: `HTTP ${response.status}: ${errorBody.slice(0, 300)}`,
        };
      }

      const json = (await response.json()) as {
        content?: { type: string; input?: unknown }[];
        stop_reason?: string;
        usage?: { input_tokens?: number; output_tokens?: number };
      };

      const toolUseBlock = json.content?.find((b) => b.type === "tool_use");
      if (!toolUseBlock) {
        return {
          ok: false,
          kind: "parse_error",
          reason: `tool_useブロックが応答に含まれていない（stop_reason=${json.stop_reason}）`,
        };
      }

      return {
        ok: true,
        output: toolUseBlock.input as RawAiOutput,
        usage: json.usage
          ? {
              inputTokens: json.usage.input_tokens ?? 0,
              outputTokens: json.usage.output_tokens ?? 0,
            }
          : undefined,
      };
    } catch (err: unknown) {
      clearTimeout(timer);
      const isAbort = err instanceof Error && err.name === "AbortError";
      if (isAbort) {
        if (attempt < maxRetries) {
          await sleep(2 ** attempt * 1000);
          attempt += 1;
          continue;
        }
        return { ok: false, kind: "timeout", reason: `${timeoutMs}ms でタイムアウトしました` };
      }
      if (attempt < maxRetries) {
        await sleep(2 ** attempt * 1000);
        attempt += 1;
        continue;
      }
      return {
        ok: false,
        kind: "api_error",
        reason: (err instanceof Error ? err.message : String(err)) + describeErrorCause(err),
      };
    }
  }
}
