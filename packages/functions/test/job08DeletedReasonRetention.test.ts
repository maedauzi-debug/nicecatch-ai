/**
 * JOB-08の削除理由別保持期間と、JOB-07との関係のテスト（FR-604・FR-608）。
 *
 * 【検証したいこと】
 * - deleted_reason = 'self_request' は暦日7日、'terminated_user' は30日、NULLは従来どおり30日
 * - 経路①（90日・deleted_at IS NULL）は論理削除済みの行に当たらない（経路間の競合がない）
 * - 7日の境界（ちょうど7日・7日未満）が正しく判定される
 * - JOB-07（softDeleteByActorUserId）が本人申請の理由を上書きしない
 *
 * 【時刻の扱い】JOB・Repositoryは内部で`new Date()`を生成せず、nowIsoを呼び出し元から
 * 受け取る設計（既存方針）。そのためこのテストでは実時刻に依存せず、固定の時刻を注入する。
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  InMemoryCandidateRepository,
  type CandidateEnrichment,
} from "../src/repositories/candidateRepository";
import type { CandidateSeed } from "../src/lib/candidateExtraction";
import { runJob08DataDeletion } from "../src/jobs/job08DataDeletion";

const CONN = "test-connection";
/** JOB-08を実行する基準時刻 */
const NOW = "2026-10-08T17:20:00.000Z";

const repo = new InMemoryCandidateRepository();

function makeSeed(overrides: Partial<CandidateSeed> = {}): CandidateSeed {
  return {
    connectionId: CONN,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorUserId: "member-1",
    actorDisplayName: "山田 太郎",
    counterpartUserIds: [],
    messageDate: "2026-10-01T09:00:00Z",
    rawReactionTypes: ["👍"],
    sourceText: "ありがとうございます",
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude",
    ...overrides,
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

/** 候補を1件作り、deleted_at・deleted_reasonを直接設定して返す */
async function createDeleted(
  messageId: string,
  deletedAt: string,
  deletedReason: "self_request" | "terminated_user" | undefined,
): Promise<number> {
  const { candidateId } = await repo.insertSeed(
    makeSeed({ messageId }),
    enrichment,
    "2026-10-01T10:00:00Z",
    "2026-10-04T09:00:00Z",
    CONN,
  );
  const record = await repo.findById(candidateId);
  record!.deletedAt = deletedAt;
  record!.deletedReason = deletedReason;
  return candidateId;
}

beforeEach(() => {
  repo.clear();
});

describe("JOB-08：deleted_reason別の保持期間（FR-604）", () => {
  it("self_request：ちょうど暦日7日経過した候補は削除される", async () => {
    // NOW - 7日 = 2026-10-01T17:20:00Z。これと同時刻のものは「7日以前」に含める。
    const id = await createDeleted("msg-7d", "2026-10-01T17:20:00.000Z", "self_request");

    const result = await runJob08DataDeletion(repo, NOW);

    expect(result.deletedCandidateIds).toContain(id);
    expect(await repo.findById(id)).toBeUndefined();
    expect(result.failedItems).toEqual([]);
  });

  it("self_request：7日未満（6日経過）の候補は削除されない", async () => {
    const id = await createDeleted("msg-6d", "2026-10-02T17:20:00.000Z", "self_request");

    const result = await runJob08DataDeletion(repo, NOW);

    expect(result.deletedCandidateIds).not.toContain(id);
    expect(await repo.findById(id)).toBeDefined();
  });

  it("self_request：7日を超えた（10日経過）候補も削除される", async () => {
    const id = await createDeleted("msg-10d", "2026-09-28T17:20:00.000Z", "self_request");

    const result = await runJob08DataDeletion(repo, NOW);

    expect(result.deletedCandidateIds).toContain(id);
  });

  it("terminated_user：7日経過では削除されない（30日が保持期間）", async () => {
    const id = await createDeleted("msg-term-7d", "2026-10-01T17:20:00.000Z", "terminated_user");

    const result = await runJob08DataDeletion(repo, NOW);

    expect(result.deletedCandidateIds).not.toContain(id);
    expect(await repo.findById(id)).toBeDefined();
  });

  it("terminated_user：30日経過で削除される", async () => {
    const id = await createDeleted("msg-term-30d", "2026-09-08T17:20:00.000Z", "terminated_user");

    const result = await runJob08DataDeletion(repo, NOW);

    expect(result.deletedCandidateIds).toContain(id);
  });

  it("deleted_reason が NULL の既存データ：7日経過では削除されず、30日経過で削除される（従来動作）", async () => {
    const notYet = await createDeleted("msg-null-7d", "2026-10-01T17:20:00.000Z", undefined);
    const due = await createDeleted("msg-null-30d", "2026-09-08T17:20:00.000Z", undefined);

    const result = await runJob08DataDeletion(repo, NOW);

    expect(result.deletedCandidateIds).not.toContain(notYet);
    expect(result.deletedCandidateIds).toContain(due);
  });

  it("self_request と terminated_user が混在しても、それぞれの保持期間で判定される", async () => {
    const selfDue = await createDeleted("msg-mix-self", "2026-09-30T00:00:00.000Z", "self_request");
    const termNotYet = await createDeleted(
      "msg-mix-term",
      "2026-09-30T00:00:00.000Z",
      "terminated_user",
    );

    const result = await runJob08DataDeletion(repo, NOW);

    expect(result.deletedCandidateIds).toContain(selfDue);
    expect(result.deletedCandidateIds).not.toContain(termNotYet);
  });
});

describe("JOB-08：経路間の優先関係", () => {
  it("経路①（90日）は論理削除済みの行に当たらない（deleted_at IS NULL が条件）", async () => {
    // message_dateが90日以前だが、本人申請で論理削除済み（まだ7日経っていない）候補。
    // 経路①の対象になってしまうと、7日ルールを待たずに消えてしまう。
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageId: "msg-old-but-requested", messageDate: "2026-01-01T00:00:00Z" }),
      enrichment,
      "2026-01-01T10:00:00Z",
      "2026-01-04T09:00:00Z",
      CONN,
    );
    const record = await repo.findById(candidateId);
    record!.deletedAt = "2026-10-07T00:00:00.000Z"; // 1日前
    record!.deletedReason = "self_request";

    const result = await runJob08DataDeletion(repo, NOW);

    expect(result.deletedCandidateIds).not.toContain(candidateId);
    expect(await repo.findById(candidateId)).toBeDefined();
  });

  it("経路①（90日）は論理削除されていない古い候補を従来どおり削除する", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageId: "msg-old", messageDate: "2026-01-01T00:00:00Z" }),
      enrichment,
      "2026-01-01T10:00:00Z",
      "2026-01-04T09:00:00Z",
      CONN,
    );

    const result = await runJob08DataDeletion(repo, NOW);

    expect(result.deletedCandidateIds).toContain(candidateId);
  });
});

describe("JOB-07：削除理由の設定と、本人申請の理由を上書きしないこと", () => {
  it("退職者の論理削除では deleted_reason = 'terminated_user' を設定する（FR-608）", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageId: "msg-term" }),
      enrichment,
      "2026-10-01T10:00:00Z",
      "2026-10-04T09:00:00Z",
      CONN,
    );

    const ids = await repo.softDeleteByActorUserId("member-1", NOW);

    expect(ids).toContain(candidateId);
    const record = await repo.findById(candidateId);
    expect(record?.deletedAt).toBe(NOW);
    expect(record?.deletedReason).toBe("terminated_user");
  });

  it("本人申請済み（deleted_at設定済み）の候補は対象外で、理由を上書きしない", async () => {
    const id = await createDeleted(
      "msg-self-then-term",
      "2026-10-07T00:00:00.000Z",
      "self_request",
    );

    const ids = await repo.softDeleteByActorUserId("member-1", NOW);

    expect(ids).not.toContain(id);
    const record = await repo.findById(id);
    expect(record?.deletedReason).toBe("self_request");
    expect(record?.deletedAt).toBe("2026-10-07T00:00:00.000Z");
  });
});
