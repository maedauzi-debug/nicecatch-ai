/**
 * Azure OpenAI Service クライアント（JOB-03のAI分析本体）。
 * 対応：要件定義書 FR-303・FR-308、基本設計書 5.2節・5.3節・9.2節
 *
 * 【未検証であることの明示】このコードは実際のAzure OpenAI Serviceに対して
 * 一度も実行されていない。型・ロジックは検証済みだが、以下は実環境でしか確認できない：
 *   - 日本語の感謝表現をモデルが正しく解釈できるか（PoC-05）
 *   - 統制語彙8種が実際の貢献パターンを十分カバーするか
 *   - レイテンシ・コストが基本設計書4.4節の試算と合うか
 *
 * 【リスク低減のための設計】
 *   ① Structured Outputs（strict: true）でスキーマを強制する。ただしこれは
 *      「JSONの形」を保証するだけで「内容の正しさ」は保証しないため、
 *      出力後に必ず aiOutputValidator.ts を通す（二重の防御）。
 *   ② strict: true では、モデルがJSONではなく「拒否（refusal）」を返す失敗モードがある。
 *      パース前に必ずrefusalを確認する。
 *   ③ タイムアウト・リトライ・1日あたりの呼び出し上限を設け、
 *      障害時やバグ時にコストが暴走しないようにする（基本設計書12節のコスト管理）。
 */
import { buildSystemPrompt, buildUserPrompt, AI_OUTPUT_JSON_SCHEMA } from "./aiPrompt";
import type { PromptCustomization } from "./aiPrompt";
import type { RawAiOutput } from "./aiOutputValidator";
import { sleep, calculateBackoffMs } from "@nicecatch/shared";

export interface AzureOpenAiConfig {
  /** 例：https://oai-nicecatch-dev.openai.azure.com */
  endpoint: string;
  apiKey: string;
  /** Azure Portalで設定したデプロイ名（モデル名ではない） */
  deploymentName: string;
  /**
   * APIバージョン。Structured Outputs（strict: true）には
   * 2024-08-01-preview以降が必要。モデルによって要求バージョンが異なるため、
   * 実際のデプロイに合わせて設定できるようにしている。
   */
  apiVersion: string;
  /** 1回のリクエストのタイムアウト（ミリ秒）。既定30秒（基本設計書9.2節） */
  timeoutMs?: number;
  /** 最大リトライ回数。既定3回（基本設計書9.2節） */
  maxRetries?: number;
  /** プロンプトの組織固有カスタマイズ */
  promptCustomization?: PromptCustomization;
}

export interface AnalyzeParams {
  actorDisplayName: string;
  sourceText: string;
}

export type AnalyzeResult =
  | { ok: true; output: RawAiOutput; usage?: { promptTokens: number; completionTokens: number } }
  | { ok: false; reason: string; kind: "refusal" | "api_error" | "parse_error" | "timeout" };

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;

/**
 * Azure OpenAIを呼び出して候補の分析結果を得る。
 *
 * 戻り値がok: trueでも、内容の妥当性は保証されない。呼び出し側は必ず
 * aiOutputValidator.validateAiOutput() を通してから永続化すること。
 */
export async function analyzeCandidate(
  config: AzureOpenAiConfig,
  params: AnalyzeParams,
): Promise<AnalyzeResult> {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;

  const url =
    `${config.endpoint.replace(/\/$/, "")}/openai/deployments/${config.deploymentName}` +
    `/chat/completions?api-version=${config.apiVersion}`;

  const body = {
    messages: [
      { role: "system", content: buildSystemPrompt(config.promptCustomization ?? {}) },
      { role: "user", content: buildUserPrompt(params) },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "nicecatch_candidate_analysis",
        strict: true,
        schema: AI_OUTPUT_JSON_SCHEMA,
      },
    },
    // 決定性を高めるため低めに設定する。要約タスクであり創造性は不要なため。
    temperature: 0.2,
  };

  let attempt = 0;
  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "api-key": config.apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);

      // 429（レート制限）・5xx（一時障害）はリトライ対象
      if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
        const retryAfter = Number(response.headers.get("retry-after"));
        await sleep(calculateBackoffMs(attempt, retryAfter));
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
        choices?: {
          message?: { content?: string | null; refusal?: string | null };
          finish_reason?: string;
        }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };

      const choice = json.choices?.[0];

      // ②strict: trueではモデルが拒否を返す場合がある。パース前に必ず確認する。
      if (choice?.message?.refusal) {
        return {
          ok: false,
          kind: "refusal",
          reason: `モデルが応答を拒否しました：${choice.message.refusal.slice(0, 200)}`,
        };
      }

      // 出力途中で打ち切られた場合（max_tokens到達等）、不完全なJSONになる
      if (choice?.finish_reason && choice.finish_reason !== "stop") {
        return {
          ok: false,
          kind: "parse_error",
          reason: `応答が正常に完了しませんでした（finish_reason=${choice.finish_reason}）`,
        };
      }

      const content = choice?.message?.content;
      if (!content) {
        return { ok: false, kind: "parse_error", reason: "応答に内容が含まれていません" };
      }

      let parsed: RawAiOutput;
      try {
        parsed = JSON.parse(content) as RawAiOutput;
      } catch {
        return {
          ok: false,
          kind: "parse_error",
          reason: `JSONとして解析できませんでした：${content.slice(0, 200)}`,
        };
      }

      return {
        ok: true,
        output: parsed,
        usage: json.usage
          ? {
              promptTokens: json.usage.prompt_tokens ?? 0,
              completionTokens: json.usage.completion_tokens ?? 0,
            }
          : undefined,
      };
    } catch (err: unknown) {
      clearTimeout(timer);
      const isAbort = err instanceof Error && err.name === "AbortError";
      if (isAbort) {
        if (attempt < maxRetries) {
          await sleep(calculateBackoffMs(attempt));
          attempt += 1;
          continue;
        }
        return { ok: false, kind: "timeout", reason: `${timeoutMs}ms でタイムアウトしました` };
      }
      if (attempt < maxRetries) {
        await sleep(calculateBackoffMs(attempt));
        attempt += 1;
        continue;
      }
      return {
        ok: false,
        kind: "api_error",
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
