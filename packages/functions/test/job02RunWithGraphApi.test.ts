import { describe, it, expect, vi, beforeEach } from "vitest";
import { runJob02 } from "../src/jobs/job02RunWithGraphApi";
import { InMemoryCandidateRepository } from "../src/repositories/candidateRepository";
import { createGuestUserChecker } from "../src/lib/guestFilter";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";
import type { AiAnalyzer } from "../src/jobs/job03RegisterCandidates";

/**
 * runJob02が、analyzer未指定の場合にresolveAnalyzerFromEnv()を呼び、
 * Graph API呼び出しの前に決定することのテスト。Graph APIと環境変数には依存しない
 * （メッセージ取得とresolveAnalyzerFromEnvだけをモックする）。
 */

const mockFetchMessages = vi.fn();
vi.mock("@nicecatch/shared", async () => {
  const actual = await vi.importActual<typeof import("@nicecatch/shared")>("@nicecatch/shared");
  return {
    ...actual,
    fetchChannelMessagesWithReplies: (...args: unknown[]) => mockFetchMessages(...args),
  };
});

const mockResolveAnalyzer = vi.fn();
vi.mock("../src/jobs/job03RegisterCandidates", async () => {
  const actual = await vi.importActual<typeof import("../src/jobs/job03RegisterCandidates")>(
    "../src/jobs/job03RegisterCandidates",
  );
  return {
    ...actual,
    resolveAnalyzerFromEnv: (...args: unknown[]) => mockResolveAnalyzer(...args),
  };
});

function makeAnalyzer() {
  const analyze = vi.fn(async () => ({
    ok: true as const,
    output: {
      actionDetail: "対応した",
      summary: "対応に感謝された",
      evidenceText: "ありがとうございます",
      categories: ["その他"],
      knowledgeCandidate: false,
      suggestedQuestions: ["どうでしたか？"],
    },
  }));
  const analyzer: AiAnalyzer = { analyze };
  return { analyzer, analyze };
}

function baseParams(repository: InMemoryCandidateRepository) {
  return {
    client: {} as never,
    accessScope: {} as never,
    repository,
    teamId: "team-1",
    channelId: "chan-1",
    connectionId: DEFAULT_CONNECTION_ID,
    selfReviewPeriodDays: 3,
    guestChecker: createGuestUserChecker([]),
  };
}

describe("runJob02：Analyzerの決定", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchMessages.mockResolvedValue([
      {
        id: "msg-1",
        createdDateTime: "2026-08-20T00:00:00.000Z",
        from: { user: { id: "poster-1", displayName: "投稿者" } },
        body: { content: "対応ありがとうございます", contentType: "text" },
        reactions: [{ reactionType: "👍", user: { user: { id: "reactor-1" } } }],
        replies: [],
      },
    ]);
  });

  it("analyzer未指定：resolveAnalyzerFromEnv()がGraph API呼び出しより前に呼ばれ、その結果のAnalyzerでAI分析が行われる", async () => {
    const { analyzer, analyze } = makeAnalyzer();
    mockResolveAnalyzer.mockReturnValue(analyzer);
    const repository = new InMemoryCandidateRepository();

    const result = await runJob02(baseParams(repository));

    expect(mockResolveAnalyzer).toHaveBeenCalledTimes(1);
    const resolveOrder = mockResolveAnalyzer.mock.invocationCallOrder[0] ?? Infinity;
    const fetchOrder = mockFetchMessages.mock.invocationCallOrder[0] ?? -1;
    expect(resolveOrder).toBeLessThan(fetchOrder);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(result.candidatesRegistered).toBe(1);
    const [record] = await repository.findAll();
    expect(record?.actionDetail).toBe("対応した"); // スタブ（"AI未接続"）ではない
  });

  it("analyzerを指定した場合：resolveAnalyzerFromEnv()は呼ばれず、指定したAnalyzerが使われる", async () => {
    const { analyzer, analyze } = makeAnalyzer();
    const repository = new InMemoryCandidateRepository();

    const result = await runJob02({ ...baseParams(repository), analyzer });

    expect(mockResolveAnalyzer).not.toHaveBeenCalled();
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(result.candidatesRegistered).toBe(1);
  });

  it("resolveAnalyzerFromEnv()が例外を投げた場合（AI_PROVIDER不備）：Graph APIを呼ばずに失敗する", async () => {
    mockResolveAnalyzer.mockImplementation(() => {
      throw new Error("環境変数 AI_PROVIDER が不正です（許容値：claude）。現在の値: (未設定)");
    });
    const repository = new InMemoryCandidateRepository();

    await expect(runJob02(baseParams(repository))).rejects.toThrow("AI_PROVIDER");

    expect(mockFetchMessages).not.toHaveBeenCalled();
    expect(await repository.findAll()).toHaveLength(0);
  });
});
