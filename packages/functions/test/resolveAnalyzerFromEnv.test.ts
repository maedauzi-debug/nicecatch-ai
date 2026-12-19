import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { resolveAnalyzerFromEnv } from "../src/jobs/job03RegisterCandidates";
import type { CandidateSeed } from "../src/lib/candidateExtraction";

/**
 * resolveAnalyzerFromEnv()（AI_PROVIDER環境変数によるAnalyzer選択）のテスト。
 * 実際のClaude APIには接続しない（fetchをスタブに差し替える）。
 */

const originalProvider = process.env.AI_PROVIDER;
const originalKey = process.env.ANTHROPIC_API_KEY;

function restoreEnv(name: string, original: string | undefined) {
  if (original === undefined) delete process.env[name];
  else process.env[name] = original;
}

function makeSeed(): CandidateSeed {
  return {
    connectionId: "conn-bbbb",
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorUserId: "u1",
    actorDisplayName: "山田 太郎",
    counterpartUserIds: ["u2"],
    messageDate: "2026-08-01T09:00:00Z",
    rawReactionTypes: ["👍"],
    sourceText: "対応ありがとうございます",
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude",
  };
}

describe("resolveAnalyzerFromEnv", () => {
  beforeEach(() => {
    delete process.env.AI_PROVIDER;
    delete process.env.ANTHROPIC_API_KEY;
  });

  afterEach(() => {
    restoreEnv("AI_PROVIDER", originalProvider);
    restoreEnv("ANTHROPIC_API_KEY", originalKey);
    vi.unstubAllGlobals();
  });

  it("AI_PROVIDER=claude かつ ANTHROPIC_API_KEY設定済み：Claude用のAnalyzerが生成され、Claude APIへ設定値どおりに呼び出す", async () => {
    process.env.AI_PROVIDER = "claude";
    process.env.ANTHROPIC_API_KEY = "test-key-should-not-leak";
    const fetchMock = vi.fn(async () => ({
      status: 200,
      ok: true,
      headers: { get: () => null },
      json: async () => ({
        content: [
          {
            type: "tool_use",
            input: {
              actionDetail: "対応した",
              summary: "対応に感謝された",
              evidenceText: "ありがとうございます",
              categories: ["その他"],
              knowledgeCandidate: false,
              suggestedQuestions: ["どうでしたか？"],
            },
          },
        ],
        usage: { input_tokens: 10, output_tokens: 5 },
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const analyzer = resolveAnalyzerFromEnv();
    const result = await analyzer.analyze(makeSeed());

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string>; body: string },
    ];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.headers["x-api-key"]).toBe("test-key-should-not-leak");
    expect((JSON.parse(init.body) as { model: string }).model).toBe("claude-sonnet-4-6");
  });

  it("AI_PROVIDER未設定：例外になり、メッセージに(未設定)と変数名が含まれる", () => {
    process.env.ANTHROPIC_API_KEY = "test-key-should-not-leak";

    expect(() => resolveAnalyzerFromEnv()).toThrow(
      "環境変数 AI_PROVIDER が不正です（許容値：claude）。現在の値: (未設定)",
    );
  });

  it.each(["azure-openai", "stub", "CLAUDE", ""])(
    "AI_PROVIDER不正値（%j）：例外になり、スタブへフォールバックしない。APIキーの値はメッセージに含まれない",
    (provider) => {
      process.env.AI_PROVIDER = provider;
      process.env.ANTHROPIC_API_KEY = "test-key-should-not-leak";

      let message = "";
      try {
        resolveAnalyzerFromEnv();
      } catch (err) {
        message = err instanceof Error ? err.message : String(err);
      }

      expect(message).toContain("環境変数 AI_PROVIDER が不正です（許容値：claude）");
      expect(message).toContain(`現在の値: ${provider}`);
      expect(message).not.toContain("test-key-should-not-leak");
    },
  );

  it("AI_PROVIDER=claude だが ANTHROPIC_API_KEY未設定：例外になる", () => {
    process.env.AI_PROVIDER = "claude";

    expect(() => resolveAnalyzerFromEnv()).toThrow(
      "環境変数 ANTHROPIC_API_KEY が設定されていません（AI_PROVIDER=claude）。",
    );
  });

  it("AI_PROVIDER=claude だが ANTHROPIC_API_KEYが空白のみ：未設定と同じ扱いで例外になる", () => {
    process.env.AI_PROVIDER = "claude";
    process.env.ANTHROPIC_API_KEY = "   ";

    expect(() => resolveAnalyzerFromEnv()).toThrow("ANTHROPIC_API_KEY");
  });
});
