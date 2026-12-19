import { describe, it, expect, vi, afterEach } from "vitest";
import { analyzeCandidateWithClaude, getClaudeApiKeyFromEnv } from "../src/lib/claudeApiClient";

const config = {
  apiKey: "dummy-key",
  model: "claude-sonnet-4-6",
  maxRetries: 0,
};

const params = { actorDisplayName: "山田 太郎", sourceText: "対応ありがとうございます" };

function mockFetchOnce(response: {
  ok?: boolean;
  status?: number;
  jsonBody?: unknown;
  textBody?: string;
}) {
  const fake = {
    ok: response.ok ?? true,
    status: response.status ?? 200,
    headers: new Headers(),
    json: async () => response.jsonBody,
    text: async () => response.textBody ?? "",
  } as unknown as Response;
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(fake));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("analyzeCandidateWithClaude — 正常系", () => {
  it("tool_useブロックの入力をパースして返す", async () => {
    mockFetchOnce({
      jsonBody: {
        content: [
          {
            type: "tool_use",
            input: {
              actionDetail: "ログを確認し迅速に対応した",
              summary: "感謝されていた",
              evidenceText: "対応ありがとうございます",
              categories: ["問題解決"],
              knowledgeCandidate: false,
              suggestedQuestions: ["どこが難しかったですか？"],
            },
          },
        ],
        usage: { input_tokens: 200, output_tokens: 80 },
      },
    });

    const result = await analyzeCandidateWithClaude(config, params);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.output.actionDetail).toBe("ログを確認し迅速に対応した");
      expect(result.usage?.inputTokens).toBe(200);
    }
  });
});

describe("analyzeCandidateWithClaude — 異常系", () => {
  it("tool_useブロックがない場合はparse_errorとして扱う", async () => {
    mockFetchOnce({
      jsonBody: {
        content: [{ type: "text", text: "すみません、お答えできません" }],
        stop_reason: "end_turn",
      },
    });

    const result = await analyzeCandidateWithClaude(config, params);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("parse_error");
  });

  it("400エラーはapi_errorとして扱い、リトライしない", async () => {
    mockFetchOnce({ ok: false, status: 400, textBody: "invalid_request_error" });

    const result = await analyzeCandidateWithClaude(config, params);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("api_error");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("contentが空でもクラッシュせずparse_errorを返す", async () => {
    mockFetchOnce({ jsonBody: { content: [] } });
    const result = await analyzeCandidateWithClaude(config, params);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("parse_error");
  });
});

describe("analyzeCandidateWithClaude — リクエスト内容", () => {
  it("正しいエンドポイント・ヘッダー・モデルでリクエストする", async () => {
    mockFetchOnce({
      jsonBody: {
        content: [
          {
            type: "tool_use",
            input: {
              actionDetail: "a",
              summary: "b",
              evidenceText: "c",
              categories: ["その他"],
              knowledgeCandidate: false,
              suggestedQuestions: [],
            },
          },
        ],
      },
    });

    await analyzeCandidateWithClaude(config, params);

    const callArgs = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const url = callArgs?.[0] as string;
    const options = callArgs?.[1] as RequestInit;
    const headers = options.headers as Record<string, string>;
    const body = JSON.parse(options.body as string);

    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(headers["x-api-key"]).toBe("dummy-key");
    expect(headers["anthropic-version"]).toBeTruthy();
    expect(body.model).toBe("claude-sonnet-4-6");
    expect(body.tool_choice).toEqual({ type: "tool", name: "submit_candidate_analysis" });
  });
});

describe("getClaudeApiKeyFromEnv — APIキーの扱い", () => {
  const originalEnv = process.env.ANTHROPIC_API_KEY;
  afterEach(() => {
    if (originalEnv === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = originalEnv;
  });

  it("環境変数が設定されていればそれを返す", () => {
    process.env.ANTHROPIC_API_KEY = "test-key-123";
    expect(getClaudeApiKeyFromEnv()).toBe("test-key-123");
  });

  it("重要：環境変数が未設定ならundefinedを返す（推測・生成は行わない）", () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(getClaudeApiKeyFromEnv()).toBeUndefined();
  });

  it("空文字のみの環境変数はundefined扱いにする", () => {
    process.env.ANTHROPIC_API_KEY = "   ";
    expect(getClaudeApiKeyFromEnv()).toBeUndefined();
  });
});

describe("analyzeCandidateWithClaude — スキーマの整合性（実装と仕様の不一致の再発防止）", () => {
  it("重要：categoriesにAzure版と同じenum制約が含まれる（共通スキーマの再利用を確認）", async () => {
    mockFetchOnce({
      jsonBody: {
        content: [
          {
            type: "tool_use",
            input: {
              actionDetail: "a",
              summary: "b",
              evidenceText: "c",
              categories: ["その他"],
              knowledgeCandidate: false,
              suggestedQuestions: [],
            },
          },
        ],
      },
    });

    await analyzeCandidateWithClaude(config, params);

    const callArgs = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const body = JSON.parse((callArgs?.[1] as RequestInit).body as string);
    const categoriesSchema = body.tools[0].input_schema.properties.categories;

    // Claude独自の簡易定義（enum制約なし）に戻っていないことを確認する。
    // これがないと、AIが統制語彙外のカテゴリを生成してもAPI側で弾かれず、
    // aiOutputValidator.tsの検証にのみ依存する状態に逆戻りする
    expect(categoriesSchema.items.enum).toBeDefined();
    expect(categoriesSchema.items.enum.length).toBeGreaterThan(0);
  });

  it("必須フィールドがAzure版のAI_OUTPUT_JSON_SCHEMAと同一である", async () => {
    mockFetchOnce({
      jsonBody: {
        content: [
          {
            type: "tool_use",
            input: {
              actionDetail: "a",
              summary: "b",
              evidenceText: "c",
              categories: ["その他"],
              knowledgeCandidate: false,
              suggestedQuestions: [],
            },
          },
        ],
      },
    });

    await analyzeCandidateWithClaude(config, params);

    const callArgs = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const body = JSON.parse((callArgs?.[1] as RequestInit).body as string);
    const required = body.tools[0].input_schema.required;

    expect([...required].sort()).toEqual(
      [
        "actionDetail",
        "summary",
        "evidenceText",
        "categories",
        "knowledgeCandidate",
        "suggestedQuestions",
      ].sort(),
    );
  });
});
