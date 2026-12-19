import { describe, it, expect, beforeEach } from "vitest";
import { InMemoryCandidateRepository } from "../src/repositories/candidateRepository";
import { runJob05ExpireSelfReviewPeriod } from "../src/jobs/job05ExpireSelfReviewPeriod";
import type { CandidateSeed } from "../src/lib/candidateExtraction";
import type { CandidateEnrichment } from "../src/repositories/candidateRepository";
import type { CandidateStatus } from "../src/lib/visibilityFilter";

import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;
function makeSeed(messageId: string): CandidateSeed {
  return {
    connectionId: CONN,
    teamId: "team-1",
    channelId: "chan-1",
    messageId,
    signalType: "reaction",
    actorUserId: "u1",
    actorDisplayName: "山田 太郎",
    counterpartUserIds: ["u2"],
    messageDate: "2026-08-01T09:00:00Z",
    rawReactionTypes: ["like"],
    sourceText: "ありがとうございます",
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude" as const,
  };
}

const enrichment: CandidateEnrichment = {
  actionDetail: "テスト用の行動内容",
  summary: "テスト用の要約",
  evidenceText: "テスト用の根拠抜粋",
  categories: ["問題解決"],
  knowledgeCandidate: false,
  suggestedQuestions: [],
};

describe("runJob05ExpireSelfReviewPeriod", () => {
  let repo: InMemoryCandidateRepository;
  beforeEach(() => {
    repo = new InMemoryCandidateRepository();
  });

  it("期限切れのpending_self_review候補をvisible_to_managerへ遷移させる", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed("msg-1"),
      enrichment,
      "2026-07-28T00:00:00Z",
      "2026-07-31T00:00:00Z",
      CONN,
    );

    const result = await runJob05ExpireSelfReviewPeriod(repo, "2026-08-01T00:00:00Z");

    expect(result.transitionedCandidateIds).toEqual([candidateId]);
    const record = await repo.findById(candidateId);
    expect(record?.status).toBe("visible_to_manager");
  });

  it("まだ期限内の候補はpending_self_reviewのまま変更しない", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed("msg-2"),
      enrichment,
      "2026-08-01T00:00:00Z",
      "2026-08-10T00:00:00Z",
      CONN,
    );

    const result = await runJob05ExpireSelfReviewPeriod(repo, "2026-08-02T00:00:00Z");

    expect(result.transitionedCandidateIds).toHaveLength(0);
    const record = await repo.findById(candidateId);
    expect(record?.status).toBe("pending_self_review");
  });

  it("重要：hidden_by_selfの候補は自動的にvisible_to_managerへ遷移しない", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed("msg-3"),
      enrichment,
      "2026-07-28T00:00:00Z",
      "2026-07-31T00:00:00Z",
      CONN,
    );
    await repo.updateStatus(candidateId, "hidden_by_self");

    const result = await runJob05ExpireSelfReviewPeriod(repo, "2026-08-01T00:00:00Z");

    expect(result.transitionedCandidateIds).toHaveLength(0);
    const record = await repo.findById(candidateId);
    expect(record?.status).toBe("hidden_by_self"); // 変化しない
  });

  it("複数件が対象になる場合、すべて遷移する", async () => {
    const a = await repo.insertSeed(
      makeSeed("msg-a"),
      enrichment,
      "2026-07-28T00:00:00Z",
      "2026-07-31T00:00:00Z",
      CONN,
    );
    const b = await repo.insertSeed(
      makeSeed("msg-b"),
      enrichment,
      "2026-07-28T00:00:00Z",
      "2026-07-30T00:00:00Z",
      CONN,
    );

    const result = await runJob05ExpireSelfReviewPeriod(repo, "2026-08-01T00:00:00Z");

    expect(result.transitionedCandidateIds.sort()).toEqual([a.candidateId, b.candidateId].sort());
  });

  it("対象が0件でもエラーにならない", async () => {
    const result = await runJob05ExpireSelfReviewPeriod(repo, "2026-08-01T00:00:00Z");
    expect(result.transitionedCandidateIds).toEqual([]);
  });
});

describe("runJob05ExpireSelfReviewPeriod — エラー処理", () => {
  it("重要：1件の更新失敗でジョブ全体が止まらず、他の候補は正常に遷移する", async () => {
    const repo = new InMemoryCandidateRepository();
    const a = await repo.insertSeed(
      makeSeed("msg-a"),
      enrichment,
      "2026-07-28T00:00:00Z",
      "2026-07-31T00:00:00Z",
      CONN,
    );
    const b = await repo.insertSeed(
      makeSeed("msg-b"),
      enrichment,
      "2026-07-28T00:00:00Z",
      "2026-07-31T00:00:00Z",
      CONN,
    );

    // aの更新だけ失敗するリポジトリでラップする
    const flakyRepo = {
      ...repo,
      findPendingSelfReviewPastDeadline: (nowIso: string) =>
        repo.findPendingSelfReviewPastDeadline(nowIso),
      findById: (id: number) => repo.findById(id),
      findAll: () => repo.findAll(),
      findVisibleToManager: (managedUserIds: readonly string[]) =>
        repo.findVisibleToManager(managedUserIds),
      findByActorUserId: (actorUserId: string) => repo.findByActorUserId(actorUserId),
      hideByManager: (id: number, t: string, n?: string) => repo.hideByManager(id, t, n),
      softDeleteByActorUserId: (actorUserId: string, deletedAtIso: string) =>
        repo.softDeleteByActorUserId(actorUserId, deletedAtIso),
      deleteByMessageDateBefore: (beforeIso: string) => repo.deleteByMessageDateBefore(beforeIso),
      deleteByDeletedAtBefore: (beforeIso: string) => repo.deleteByDeletedAtBefore(beforeIso),
      // CandidateRepositoryに追加された経路②（FR-604本人削除申請）の
      // メソッド。このテストの検証対象ではないため、既存メソッドと同じく
      // インメモリ実装へそのまま委譲する（アサーションは変更していない）。
      deleteSelfRequestedBefore: (beforeIso: string) => repo.deleteSelfRequestedBefore(beforeIso),
      insertSeed: repo.insertSeed.bind(repo),
      updateStatus: async (candidateId: number, status: CandidateStatus) => {
        if (candidateId === a.candidateId) throw new Error("DB接続エラー（模擬）");
        return repo.updateStatus(candidateId, status);
      },
    };

    const result = await runJob05ExpireSelfReviewPeriod(flakyRepo, "2026-08-01T00:00:00Z");

    // bは正常に遷移し、aは失敗として記録される
    expect(result.transitionedCandidateIds).toEqual([b.candidateId]);
    expect(result.failedItems).toHaveLength(1);
    expect(result.failedItems[0]?.candidateId).toBe(a.candidateId);
    expect(result.failedItems[0]?.reason).toContain("DB接続エラー");
  });

  it("失敗した候補はpending_self_reviewのまま残り、次回実行で再試行される", async () => {
    const repo = new InMemoryCandidateRepository();
    const a = await repo.insertSeed(
      makeSeed("msg-a"),
      enrichment,
      "2026-07-28T00:00:00Z",
      "2026-07-31T00:00:00Z",
      CONN,
    );

    let shouldFail = true;
    const flakyRepo = {
      ...repo,
      findPendingSelfReviewPastDeadline: (nowIso: string) =>
        repo.findPendingSelfReviewPastDeadline(nowIso),
      findById: (id: number) => repo.findById(id),
      findAll: () => repo.findAll(),
      findVisibleToManager: (managedUserIds: readonly string[]) =>
        repo.findVisibleToManager(managedUserIds),
      findByActorUserId: (actorUserId: string) => repo.findByActorUserId(actorUserId),
      hideByManager: (id: number, t: string, n?: string) => repo.hideByManager(id, t, n),
      softDeleteByActorUserId: (actorUserId: string, deletedAtIso: string) =>
        repo.softDeleteByActorUserId(actorUserId, deletedAtIso),
      deleteByMessageDateBefore: (beforeIso: string) => repo.deleteByMessageDateBefore(beforeIso),
      deleteByDeletedAtBefore: (beforeIso: string) => repo.deleteByDeletedAtBefore(beforeIso),
      // CandidateRepositoryに追加された経路②（FR-604本人削除申請）の
      // メソッド。このテストの検証対象ではないため、既存メソッドと同じく
      // インメモリ実装へそのまま委譲する（アサーションは変更していない）。
      deleteSelfRequestedBefore: (beforeIso: string) => repo.deleteSelfRequestedBefore(beforeIso),
      insertSeed: repo.insertSeed.bind(repo),
      updateStatus: async (candidateId: number, status: CandidateStatus) => {
        if (shouldFail) throw new Error("一時的な障害");
        return repo.updateStatus(candidateId, status);
      },
    };

    // 1回目：失敗
    await runJob05ExpireSelfReviewPeriod(flakyRepo, "2026-08-01T00:00:00Z");
    expect((await repo.findById(a.candidateId))?.status).toBe("pending_self_review");

    // 2回目：障害が解消すれば正常に遷移する
    shouldFail = false;
    const retry = await runJob05ExpireSelfReviewPeriod(flakyRepo, "2026-08-01T00:00:00Z");
    expect(retry.transitionedCandidateIds).toEqual([a.candidateId]);
    expect((await repo.findById(a.candidateId))?.status).toBe("visible_to_manager");
  });
});
