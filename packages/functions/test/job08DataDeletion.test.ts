import { describe, it, expect, beforeEach, vi } from "vitest";
import { InMemoryCandidateRepository } from "../src/repositories/candidateRepository";
import { runJob08DataDeletion } from "../src/jobs/job08DataDeletion";
import type { CandidateSeed } from "../src/lib/candidateExtraction";
import type { CandidateEnrichment } from "../src/repositories/candidateRepository";

import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;
function makeSeed(overrides: Partial<CandidateSeed> = {}): CandidateSeed {
  return {
    connectionId: CONN,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: `msg-${Math.random()}`,
    signalType: "reaction",
    actorUserId: "u1",
    actorDisplayName: "テストユーザー",
    counterpartUserIds: [],
    messageDate: "2026-08-01T09:00:00Z",
    rawReactionTypes: ["like"],
    sourceText: "ありがとうございます",
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude" as const,
    ...overrides,
  };
}

const enrichment: CandidateEnrichment = {
  actionDetail: "テスト用の行動内容",
  summary: "テスト用の要約",
  evidenceText: "ありがとうございます",
  categories: ["問題解決"],
  knowledgeCandidate: false,
  suggestedQuestions: [],
};

describe("runJob08DataDeletion（InMemory）", () => {
  let candidateRepo: InMemoryCandidateRepository;

  beforeEach(() => {
    candidateRepo = new InMemoryCandidateRepository();
  });

  it("経路①：message_dateが90日以前の候補が物理削除される", async () => {
    const { candidateId } = await candidateRepo.insertSeed(
      makeSeed({ messageDate: "2026-01-01T00:00:00Z" }),
      enrichment,
      "2026-01-01T02:00:00Z",
      "2026-01-04T00:00:00Z",
      CONN,
    );

    const result = await runJob08DataDeletion(candidateRepo, "2026-08-01T00:00:00Z");

    expect(result.deletedCandidateIds).toEqual([candidateId]);
    expect(await candidateRepo.findById(candidateId)).toBeUndefined();
  });

  it("経路③：JOB-07由来のdeletedAtが30日以前の候補が物理削除される", async () => {
    const { candidateId } = await candidateRepo.insertSeed(
      makeSeed({ messageDate: "2026-08-01T00:00:00Z" }), // messageDate自体は新しい
      enrichment,
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await candidateRepo.softDeleteByActorUserId("u1", "2026-06-01T00:00:00Z"); // 30日以上前に論理削除

    const result = await runJob08DataDeletion(candidateRepo, "2026-08-01T00:00:00Z");

    expect(result.deletedCandidateIds).toEqual([candidateId]);
    expect(await candidateRepo.findById(candidateId)).toBeUndefined();
  });

  it("両経路の対象がある場合、両方とも物理削除される", async () => {
    const s1 = await candidateRepo.insertSeed(
      makeSeed({ messageDate: "2026-01-01T00:00:00Z", messageId: "m1" }),
      enrichment,
      "2026-01-01T02:00:00Z",
      "2026-01-04T00:00:00Z",
      CONN,
    );
    const s2 = await candidateRepo.insertSeed(
      makeSeed({ messageDate: "2026-08-01T00:00:00Z", messageId: "m2" }),
      enrichment,
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await candidateRepo.softDeleteByActorUserId("u1", "2026-06-01T00:00:00Z");

    const result = await runJob08DataDeletion(candidateRepo, "2026-08-01T00:00:00Z");

    expect(result.deletedCandidateIds).toHaveLength(2);
    expect(result.deletedCandidateIds).toEqual(
      expect.arrayContaining([s1.candidateId, s2.candidateId]),
    );
  });

  it("削除対象がない場合、正常終了する", async () => {
    const result = await runJob08DataDeletion(candidateRepo, "2026-08-01T00:00:00Z");

    expect(result.deletedCandidateIds).toEqual([]);
    expect(result.failedItems).toEqual([]);
  });

  it("再実行：一度削除された候補は再対象にならない（冪等性）", async () => {
    const { candidateId } = await candidateRepo.insertSeed(
      makeSeed({ messageDate: "2026-01-01T00:00:00Z" }),
      enrichment,
      "2026-01-01T02:00:00Z",
      "2026-01-04T00:00:00Z",
      CONN,
    );

    const first = await runJob08DataDeletion(candidateRepo, "2026-08-01T00:00:00Z");
    const second = await runJob08DataDeletion(candidateRepo, "2026-08-01T00:00:00Z");

    expect(first.deletedCandidateIds).toEqual([candidateId]);
    expect(second.deletedCandidateIds).toEqual([]);
  });

  it("1経路が失敗しても、もう一方の経路の処理は継続する（failedItems記録）", async () => {
    const { candidateId } = await candidateRepo.insertSeed(
      makeSeed({ messageDate: "2026-08-01T00:00:00Z" }),
      enrichment,
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await candidateRepo.softDeleteByActorUserId("u1", "2026-06-01T00:00:00Z");

    // 経路①（deleteByMessageDateBefore）だけ失敗させる
    const originalMethod = candidateRepo.deleteByMessageDateBefore.bind(candidateRepo);
    vi.spyOn(candidateRepo, "deleteByMessageDateBefore").mockImplementation(async () => {
      throw new Error("模擬エラー");
    });

    const result = await runJob08DataDeletion(candidateRepo, "2026-08-01T00:00:00Z");

    expect(result.failedItems).toEqual([{ route: "message_date_90days", reason: "模擬エラー" }]);
    // 経路③は正常に処理され続けたことを確認
    expect(result.deletedCandidateIds).toEqual([candidateId]);

    vi.mocked(candidateRepo.deleteByMessageDateBefore).mockRestore();
    void originalMethod;
  });
});

describe("runJob08DataDeletion（Azure SQL、SQL呼び出しロジックの検証のみ）", () => {
  it("nowIsoから90日前・30日前を正しく計算し、それぞれのRepositoryメソッドへ渡す", async () => {
    const calls: { method: string; arg: string }[] = [];
    const mockRepo = {
      deleteByMessageDateBefore: vi.fn(async (before: string) => {
        calls.push({ method: "message", arg: before });
        return [];
      }),
      deleteByDeletedAtBefore: vi.fn(async (before: string) => {
        calls.push({ method: "deleted", arg: before });
        return [];
      }),
    };

    await runJob08DataDeletion(mockRepo as never, "2026-08-01T00:00:00.000Z");

    const messageCall = calls.find((c) => c.method === "message");
    const deletedCall = calls.find((c) => c.method === "deleted");
    expect(messageCall?.arg).toBe("2026-05-03T00:00:00.000Z"); // 90日前
    expect(deletedCall?.arg).toBe("2026-07-02T00:00:00.000Z"); // 30日前
  });
});
