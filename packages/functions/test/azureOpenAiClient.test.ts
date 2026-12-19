import { describe, it, expect, vi, afterEach } from "vitest";
import { analyzeCandidate, type AzureOpenAiConfig } from "../src/lib/azureOpenAiClient";

const config: AzureOpenAiConfig = {
  endpoint: "https://example.openai.azure.com",
  apiKey: "dummy-key",
  deploymentName: "gpt-4o",
  apiVersion: "2024-10-21",
  maxRetries: 0, // テストではリトライ待機を避ける
};

const params = { actorDisplayName: "山田 太郎", sourceText: "確認ありがとうございます" };

function mockFetchOnce(response: Partial<Response> & { jsonBody?: unknown; textBody?: string }) {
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

describe("analyzeCandidate — 正常系", () => {
  it("正しい応答をパースして返す", async () => {
    mockFetchOnce({
      jsonBody: {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                actionDetail: "ログ確認を迅速に実施した",
                summary: "感謝されていた",
                evidenceText: "確認ありがとうございます",
                categories: ["問題解決"],
                knowledgeCandidate: false,
                suggestedQuestions: ["どこが難しかったですか？"],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      },
    });

    const result = await analyzeCandidate(config, params);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.output.actionDetail).toBe("ログ確認を迅速に実施した");
      expect(result.usage?.promptTokens).toBe(100);
    }
  });
});

describe("analyzeCandidate — 失敗モード（実環境で起こりうるケース）", () => {
  it("重要：モデルが拒否（refusal）を返した場合、パースを試みずに拒否として扱う", async () => {
    // Structured Outputs（strict: true）特有の失敗モード。
    // contentがnullでrefusalに理由が入る。これを見落とすとJSONパースエラーとして
    // 誤分類され、原因調査が困難になる。
    mockFetchOnce({
      jsonBody: {
        choices: [
          {
            finish_reason: "stop",
            message: { content: null, refusal: "この内容には応答できません" },
          },
        ],
      },
    });

    const result = await analyzeCandidate(config, params);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("refusal");
      expect(result.reason).toContain("応答できません");
    }
  });

  it("応答が途中で打ち切られた場合（finish_reason=length）はparse_errorとして扱う", async () => {
    mockFetchOnce({
      jsonBody: {
        choices: [{ finish_reason: "length", message: { content: '{"actionDetail":"途中で' } }],
      },
    });

    const result = await analyzeCandidate(config, params);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("parse_error");
  });

  it("不正なJSONが返った場合はparse_errorとして扱う", async () => {
    mockFetchOnce({
      jsonBody: {
        choices: [{ finish_reason: "stop", message: { content: "これはJSONではありません" } }],
      },
    });

    const result = await analyzeCandidate(config, params);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("parse_error");
  });

  it("contentが空の場合はparse_errorとして扱う", async () => {
    mockFetchOnce({
      jsonBody: { choices: [{ finish_reason: "stop", message: { content: "" } }] },
    });

    const result = await analyzeCandidate(config, params);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("parse_error");
  });

  it("400エラー（スキーマ不正等）はapi_errorとして扱い、リトライしない", async () => {
    mockFetchOnce({ ok: false, status: 400, textBody: "invalid_request_error: schema issue" });

    const result = await analyzeCandidate(config, params);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("api_error");
      expect(result.reason).toContain("400");
    }
    // 400は恒久的エラーなのでリトライせず1回で終わること
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("choicesが空の応答でもクラッシュせずparse_errorを返す", async () => {
    mockFetchOnce({ jsonBody: { choices: [] } });

    const result = await analyzeCandidate(config, params);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("parse_error");
  });
});

describe("analyzeCandidate — リトライ挙動", () => {
  it("429（レート制限）はリトライする", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers(),
        json: async () => ({}),
        text: async () => "rate limited",
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  actionDetail: "a",
                  summary: "b",
                  evidenceText: "c",
                  categories: ["その他"],
                  knowledgeCandidate: false,
                  suggestedQuestions: [],
                }),
              },
            },
          ],
        }),
        text: async () => "",
      } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    const result = await analyzeCandidate({ ...config, maxRetries: 2 }, params);
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("リトライ上限を超えたら諦めてapi_errorを返す（無限リトライでコストが暴走しない）", async () => {
    mockFetchOnce({ ok: false, status: 503, textBody: "service unavailable" });

    const result = await analyzeCandidate({ ...config, maxRetries: 0 }, params);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("api_error");
  });
});

describe("analyzeCandidate — リクエスト内容", () => {
  it("Structured Outputs（strict: true）を指定している", async () => {
    mockFetchOnce({
      jsonBody: {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                actionDetail: "a",
                summary: "b",
                evidenceText: "c",
                categories: ["その他"],
                knowledgeCandidate: false,
                suggestedQuestions: [],
              }),
            },
          },
        ],
      },
    });

    await analyzeCandidate(config, params);

    const callArgs = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const sentBody = JSON.parse((callArgs?.[1] as RequestInit).body as string);
    expect(sentBody.response_format.type).toBe("json_schema");
    expect(sentBody.response_format.json_schema.strict).toBe(true);
  });

  it("URLにデプロイ名とAPIバージョンが正しく含まれる", async () => {
    mockFetchOnce({
      jsonBody: {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                actionDetail: "a",
                summary: "b",
                evidenceText: "c",
                categories: ["その他"],
                knowledgeCandidate: false,
                suggestedQuestions: [],
              }),
            },
          },
        ],
      },
    });

    await analyzeCandidate(config, params);

    const callArgs = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const url = callArgs?.[0] as string;
    expect(url).toContain("/openai/deployments/gpt-4o/chat/completions");
    expect(url).toContain("api-version=2024-10-21");
  });
});
