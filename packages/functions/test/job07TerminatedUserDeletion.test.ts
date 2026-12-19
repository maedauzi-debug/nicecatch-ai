import { describe, it, expect, beforeEach } from "vitest";
import { InMemoryCandidateRepository } from "../src/repositories/candidateRepository";
import { InMemoryUserRepository } from "../src/repositories/userRepository";
import { runJob07TerminatedUserDeletion } from "../src/jobs/job07TerminatedUserDeletion";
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

describe("runJob07TerminatedUserDeletion", () => {
  let candidateRepo: InMemoryCandidateRepository;
  let userRepo: InMemoryUserRepository;

  beforeEach(() => {
    candidateRepo = new InMemoryCandidateRepository();
    userRepo = new InMemoryUserRepository();
  });

  it("account_enabled=falseのユーザーを取得し、そのactor_user_id一致の候補を論理削除する", async () => {
    userRepo.upsertUser(
      { userId: "u1", displayName: "退職者", isGuest: false, accountEnabled: false, mail: null },
      "2026-08-01T00:00:00Z",
      CONN,
    );
    const { candidateId } = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "u1" }),
      enrichment,
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const result = await runJob07TerminatedUserDeletion(
      userRepo,
      candidateRepo,
      "2026-08-10T01:00:00Z",
    );

    expect(result.deletedCandidateIds).toEqual([candidateId]);
    const record = await candidateRepo.findById(candidateId);
    expect(record?.deletedAt).toBe("2026-08-10T01:00:00Z");
  });

  it("counterpart_user_idのみ一致する候補は対象外", async () => {
    userRepo.upsertUser(
      { userId: "u1", displayName: "退職者", isGuest: false, accountEnabled: false, mail: null },
      "2026-08-01T00:00:00Z",
      CONN,
    );
    const { candidateId } = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "u2", counterpartUserIds: ["u1"] }),
      enrichment,
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const result = await runJob07TerminatedUserDeletion(
      userRepo,
      candidateRepo,
      "2026-08-10T01:00:00Z",
    );

    expect(result.deletedCandidateIds).toEqual([]);
    const record = await candidateRepo.findById(candidateId);
    expect(record?.deletedAt).toBeUndefined();
  });

  it("既にdeleted_atが設定済みの候補は対象外", async () => {
    userRepo.upsertUser(
      { userId: "u1", displayName: "退職者", isGuest: false, accountEnabled: false, mail: null },
      "2026-08-01T00:00:00Z",
      CONN,
    );
    const { candidateId } = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "u1" }),
      enrichment,
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await candidateRepo.softDeleteByActorUserId("u1", "2026-08-05T00:00:00Z");

    const result = await runJob07TerminatedUserDeletion(
      userRepo,
      candidateRepo,
      "2026-08-10T01:00:00Z",
    );

    expect(result.deletedCandidateIds).toEqual([]);
    const record = await candidateRepo.findById(candidateId);
    expect(record?.deletedAt).toBe("2026-08-05T00:00:00Z"); // 上書きされない
  });

  it("statusが変更されない", async () => {
    userRepo.upsertUser(
      { userId: "u1", displayName: "退職者", isGuest: false, accountEnabled: false, mail: null },
      "2026-08-01T00:00:00Z",
      CONN,
    );
    const { candidateId } = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "u1" }),
      enrichment,
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(candidateId, "visible_to_manager");

    await runJob07TerminatedUserDeletion(userRepo, candidateRepo, "2026-08-10T01:00:00Z");

    const record = await candidateRepo.findById(candidateId);
    expect(record?.status).toBe("visible_to_manager");
  });

  it("複数の退職ユーザーを処理できる", async () => {
    userRepo.upsertUser(
      { userId: "u1", displayName: "退職者1", isGuest: false, accountEnabled: false, mail: null },
      "2026-08-01T00:00:00Z",
      CONN,
    );
    userRepo.upsertUser(
      { userId: "u2", displayName: "退職者2", isGuest: false, accountEnabled: false, mail: null },
      "2026-08-01T00:00:00Z",
      CONN,
    );
    const c1 = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "u1" }),
      enrichment,
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const c2 = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "u2" }),
      enrichment,
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const result = await runJob07TerminatedUserDeletion(
      userRepo,
      candidateRepo,
      "2026-08-10T01:00:00Z",
    );

    expect(result.deletedCandidateIds).toHaveLength(2);
    expect(result.deletedCandidateIds).toEqual(
      expect.arrayContaining([c1.candidateId, c2.candidateId]),
    );
  });

  it("退職ユーザーが0件でも正常終了する", async () => {
    const result = await runJob07TerminatedUserDeletion(
      userRepo,
      candidateRepo,
      "2026-08-10T01:00:00Z",
    );

    expect(result.deletedCandidateIds).toEqual([]);
    expect(result.failedItems).toEqual([]);
  });

  it("退職ユーザーに対象候補が1件もなくても正常終了する", async () => {
    userRepo.upsertUser(
      { userId: "u1", displayName: "退職者", isGuest: false, accountEnabled: false, mail: null },
      "2026-08-01T00:00:00Z",
      CONN,
    );

    const result = await runJob07TerminatedUserDeletion(
      userRepo,
      candidateRepo,
      "2026-08-10T01:00:00Z",
    );

    expect(result.deletedCandidateIds).toEqual([]);
  });
});
