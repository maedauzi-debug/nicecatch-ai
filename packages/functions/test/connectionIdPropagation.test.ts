import { describe, it, expect, vi, beforeEach } from "vitest";
import { registerCandidates } from "../src/jobs/job03RegisterCandidates";
import { runJob01 } from "../src/jobs/job01FetchMessages";
import {
  InMemoryCandidateRepository,
  AzureSqlCandidateRepository,
} from "../src/repositories/candidateRepository";
import { InMemoryTargetChannelRepository } from "../src/repositories/targetChannelRepository";
import { InMemoryChannelFetchStatusRepository } from "../src/repositories/channelFetchStatusRepository";
import { createGuestUserChecker } from "../src/lib/guestFilter";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";
import type { CandidateSeed } from "../src/lib/candidateExtraction";

/**
 * connection_idがJOB-01→JOB-02→JOB-03→candidateRepository→INSERT文まで
 * 途切れず伝播することの検証（実DB・実Graph APIには接続しない）。
 */

// Graph APIからのメッセージ取得だけをモックする（ネットワークアクセスを避けるため）。
const mockFetchMessages = vi.fn();
vi.mock("@nicecatch/shared", async () => {
  const actual = await vi.importActual<typeof import("@nicecatch/shared")>("@nicecatch/shared");
  return {
    ...actual,
    fetchChannelMessagesWithReplies: (...args: unknown[]) => mockFetchMessages(...args),
  };
});

// runJob01→runJob02は、analyzer未指定の場合にresolveAnalyzerFromEnv()（AI_PROVIDER）を
// 呼ぶ。このテストの関心はconnectionIdの伝播であり、実AIや環境変数には依存させないため、
// この関数だけをスタブ返却に差し替える（registerCandidates等の他のエクスポートは実物のまま）。
vi.mock("../src/jobs/job03RegisterCandidates", async () => {
  const actual = await vi.importActual<typeof import("../src/jobs/job03RegisterCandidates")>(
    "../src/jobs/job03RegisterCandidates",
  );
  return { ...actual, resolveAnalyzerFromEnv: () => actual.createStubAnalyzer() };
});

function makeSeed(overrides: Partial<CandidateSeed> = {}): CandidateSeed {
  return {
    connectionId: "conn-cccc",
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorUserId: "u1",
    actorDisplayName: "山田 太郎",
    counterpartUserIds: ["u2", "u3"],
    messageDate: "2026-08-01T09:00:00Z",
    rawReactionTypes: ["👍"],
    sourceText: "ありがとうございます",
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude" as const,
    ...overrides,
  };
}

describe("registerCandidates → insertSeed（JOB-03）", () => {
  it("Job03Params.connectionIdが、insertSeedの第5引数としてそのまま渡される", async () => {
    const repository = new InMemoryCandidateRepository();
    const spy = vi.spyOn(repository, "insertSeed");

    await registerCandidates({
      connectionId: "conn-ccccc",
      seeds: [makeSeed()],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[4]).toBe("conn-ccccc");
  });
});

describe("runJob01 → … → insertSeed（JOB-01からINSERT直前までの通し）", () => {
  beforeEach(() => {
    mockFetchMessages.mockReset();
  });

  it("runJob01に渡したconnectionIdが、生成されたSeedとinsertSeedの引数に入る", async () => {
    // 感謝キーワード＋リアクション（👍）付きの実在形メッセージ（Graph APIレスポンスの最小形）
    mockFetchMessages.mockResolvedValue([
      {
        id: "msg-e2e-1",
        createdDateTime: "2026-08-20T00:00:00.000Z",
        from: { user: { id: "poster-1", displayName: "投稿者" } },
        body: { content: "対応ありがとうございます", contentType: "text" },
        reactions: [{ reactionType: "👍", user: { user: { id: "reactor-1" } } }],
        replies: [],
      },
    ]);

    const candidateRepository = new InMemoryCandidateRepository();
    const insertSpy = vi.spyOn(candidateRepository, "insertSeed");

    const targetChannelRepository = new InMemoryTargetChannelRepository([
      {
        teamId: "team-1",
        channelId: "chan-1",
        teamDisplayName: "T",
        channelDisplayName: "C",
        isActive: true,
      },
    ]);
    const findChannelsSpy = vi.spyOn(targetChannelRepository, "findActiveChannels");

    await runJob01({
      connectionId: "conn-aaa",
      client: {} as never,
      targetChannelRepository,
      channelFetchStatusRepository: new InMemoryChannelFetchStatusRepository(),
      repository: candidateRepository,
      selfReviewPeriodDays: 3,
      guestChecker: createGuestUserChecker([]),
      executedAtIso: "2026-09-01T00:00:00.000Z",
    });

    // チャネル取得（M_TARGET_CHANNEL）にも、同じconnectionIdが渡される
    expect(findChannelsSpy).toHaveBeenCalledWith("conn-aaa");

    expect(insertSpy).toHaveBeenCalledTimes(1);
    const [seed, , , , connectionIdArg] = insertSpy.mock.calls[0] ?? [];
    expect(connectionIdArg).toBe("conn-aaa"); // JOB-03からinsertSeedへ
    expect((seed as CandidateSeed).connectionId).toBe("conn-aaa"); // JOB-02が生成したSeedにも入っている
    // 候補判定（リアクション判定）の結果自体は従来どおり：投稿者が対象者、リアクションした人が相手
    expect((seed as CandidateSeed).actorUserId).toBe("poster-1");
    expect((seed as CandidateSeed).counterpartUserIds).toEqual(["reactor-1"]);
  });
});

describe("AzureSqlCandidateRepository.insertSeed（SQL文のconnection_id）", () => {
  /** 呼び出しごとに、クエリ文・パラメータを記録し、あらかじめ用意した結果を順に返す。 */
  function makeRecordingPool(results: unknown[]) {
    const calls: { text: string; inputs: { name: string; value: unknown }[] }[] = [];
    let idx = 0;
    const pool = {
      request: vi.fn(() => {
        const inputs: { name: string; value: unknown }[] = [];
        const req = {
          input: vi.fn((name: string, _type: unknown, value: unknown) => {
            inputs.push({ name, value });
            return req;
          }),
          query: vi.fn(async (text: string) => {
            calls.push({ text, inputs });
            const r = results[idx];
            idx += 1;
            return r;
          }),
        };
        return req;
      }),
    };
    return { pool, calls };
  }

  it("T_CANDIDATEとT_CANDIDATE_COUNTERPARTの両INSERTにconnection_id列とパラメータが含まれる", async () => {
    const { pool, calls } = makeRecordingPool([
      { recordset: [] }, // 冪等キーの事前SELECT：既存なし
      { recordset: [{ candidate_id: 7 }] }, // INSERT INTO T_CANDIDATE
      { recordset: [] }, // COUNTERPART（u2）
      { recordset: [] }, // COUNTERPART（u3）
    ]);
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.insertSeed(
      makeSeed(),
      {
        actionDetail: "a",
        summary: "s",
        evidenceText: "e",
        categories: ["その他"],
        knowledgeCandidate: false,
        suggestedQuestions: [],
      },
      "2026-08-02T02:00:00Z",
      "2026-08-05T09:00:00Z",
      DEFAULT_CONNECTION_ID,
    );

    expect(result).toEqual({ candidateId: 7, inserted: true });

    // T_CANDIDATE INSERT
    const candidateInsert = calls.find((c) => c.text.includes("INSERT INTO T_CANDIDATE ("));
    expect(candidateInsert?.text).toContain("(connection_id, team_id, channel_id, message_id,");
    expect(candidateInsert?.text).toContain("VALUES (@connectionId, @teamId, @channelId,");
    expect(candidateInsert?.inputs).toEqual(
      expect.arrayContaining([{ name: "connectionId", value: DEFAULT_CONNECTION_ID }]),
    );

    // T_CANDIDATE_COUNTERPART INSERT（counterpart 2人分）
    const counterpartInserts = calls.filter((c) =>
      c.text.includes("INSERT INTO T_CANDIDATE_COUNTERPART"),
    );
    expect(counterpartInserts).toHaveLength(2);
    for (const c of counterpartInserts) {
      expect(c.text).toContain("(connection_id, candidate_id, user_id)");
      expect(c.text).toContain("VALUES (@connectionId, @candidateId, @userId)");
      expect(c.inputs).toEqual(
        expect.arrayContaining([{ name: "connectionId", value: DEFAULT_CONNECTION_ID }]),
      );
    }
  });
});
