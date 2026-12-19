import { describe, it, expect, beforeEach, vi } from "vitest";
import { InMemoryCandidateRepository } from "../src/repositories/candidateRepository";
import { InMemoryOrgRelationRepository } from "../src/repositories/orgRelationRepository";
import { InMemoryOneOnOneScheduleRepository } from "../src/repositories/oneOnOneScheduleRepository";
import {
  runJob06ManagerDigest,
  sendManagerDigestNotifications,
} from "../src/jobs/job06ManagerDigest";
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
    actorUserId: "member-1",
    actorDisplayName: "配下メンバー",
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

describe("runJob06ManagerDigest", () => {
  let candidateRepo: InMemoryCandidateRepository;
  let orgRepo: InMemoryOrgRelationRepository;
  let scheduleRepo: InMemoryOneOnOneScheduleRepository;

  beforeEach(() => {
    candidateRepo = new InMemoryCandidateRepository();
    orgRepo = new InMemoryOrgRelationRepository();
    scheduleRepo = new InMemoryOneOnOneScheduleRepository();
  });

  it("翌日に1on1予定がある管理者について、配下メンバーの未確認候補をダイジェストにする", async () => {
    // 実行日：2026-08-25、翌日：2026-08-26
    scheduleRepo.add({ managerUserId: "mgr-1", scheduleDate: "2026-08-26", connectionId: CONN });
    orgRepo.add({
      managerUserId: "mgr-1",
      memberUserId: "member-1",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
      connectionId: CONN, // JOB-06は予定のConnectionの組織関係だけを参照する
    });
    const { candidateId } = await candidateRepo.insertSeed(
      makeSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(candidateId, "visible_to_manager");
    const allCandidates = await candidateRepo.findAll();

    const result = await runJob06ManagerDigest(
      scheduleRepo,
      orgRepo,
      allCandidates,
      "2026-08-25T01:00:00Z",
    );

    expect(result.digests).toHaveLength(1);
    expect(result.digests[0]?.managerUserId).toBe("mgr-1");
    expect(result.digests[0]?.candidates).toHaveLength(1);
    expect(result.digests[0]?.candidates[0]?.candidateId).toBe(candidateId);
  });

  it("翌日に1on1予定がない管理者は、ダイジェスト対象に含まれない", async () => {
    scheduleRepo.add({ managerUserId: "mgr-1", scheduleDate: "2026-08-27", connectionId: CONN }); // 翌々日
    orgRepo.add({
      managerUserId: "mgr-1",
      memberUserId: "member-1",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
      connectionId: CONN, // JOB-06は予定のConnectionの組織関係だけを参照する
    });
    const allCandidates = await candidateRepo.findAll();

    const result = await runJob06ManagerDigest(
      scheduleRepo,
      orgRepo,
      allCandidates,
      "2026-08-25T01:00:00Z",
    );

    expect(result.digests).toHaveLength(0);
  });

  it("複数の管理者に翌日予定がある場合、それぞれのダイジェストが生成される", async () => {
    scheduleRepo.add({ managerUserId: "mgr-1", scheduleDate: "2026-08-26", connectionId: CONN });
    scheduleRepo.add({ managerUserId: "mgr-2", scheduleDate: "2026-08-26", connectionId: CONN });
    orgRepo.add({
      managerUserId: "mgr-1",
      memberUserId: "member-1",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
      connectionId: CONN, // JOB-06は予定のConnectionの組織関係だけを参照する
    });
    orgRepo.add({
      managerUserId: "mgr-2",
      memberUserId: "member-2",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
      connectionId: CONN, // JOB-06は予定のConnectionの組織関係だけを参照する
    });
    const c1 = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "member-1" }),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(c1.candidateId, "visible_to_manager");
    const c2 = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "member-2" }),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(c2.candidateId, "visible_to_manager");
    const allCandidates = await candidateRepo.findAll();

    const result = await runJob06ManagerDigest(
      scheduleRepo,
      orgRepo,
      allCandidates,
      "2026-08-25T01:00:00Z",
    );

    expect(result.digests).toHaveLength(2);
    const mgr1Digest = result.digests.find((d) => d.managerUserId === "mgr-1");
    const mgr2Digest = result.digests.find((d) => d.managerUserId === "mgr-2");
    expect(mgr1Digest?.candidates).toHaveLength(1);
    expect(mgr2Digest?.candidates).toHaveLength(1);
  });

  it("pending_self_review状態の候補はダイジェストに含まれない（既存の可視性ルールに従う）", async () => {
    scheduleRepo.add({ managerUserId: "mgr-1", scheduleDate: "2026-08-26", connectionId: CONN });
    orgRepo.add({
      managerUserId: "mgr-1",
      memberUserId: "member-1",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
      connectionId: CONN, // JOB-06は予定のConnectionの組織関係だけを参照する
    });
    await candidateRepo.insertSeed(
      makeSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    // statusをvisible_to_managerへ更新しない（デフォルトのpending_self_reviewのまま）
    const allCandidates = await candidateRepo.findAll();

    const result = await runJob06ManagerDigest(
      scheduleRepo,
      orgRepo,
      allCandidates,
      "2026-08-25T01:00:00Z",
    );

    expect(result.digests).toHaveLength(1);
    expect(result.digests[0]?.candidates).toHaveLength(0);
  });

  it("該当する1on1予定が1件もない場合、空のダイジェスト結果を返す", async () => {
    const allCandidates = await candidateRepo.findAll();

    const result = await runJob06ManagerDigest(
      scheduleRepo,
      orgRepo,
      allCandidates,
      "2026-08-25T01:00:00Z",
    );

    expect(result.digests).toEqual([]);
  });
});

describe("sendManagerDigestNotifications（Phase 6）", () => {
  function makeMockUserRepository(mailByUserId: Record<string, string | null>) {
    return {
      upsertUser: vi.fn(),
      findDisabledUserIds: vi.fn(async () => []),
      findMailByUserId: vi.fn(
        async (userId: string, _connectionId: string) => mailByUserId[userId] ?? null,
      ),
    };
  }

  it("6. 管理者1人の場合、1通のNotificationService呼び出しになる", async () => {
    const userRepo = makeMockUserRepository({ "mgr-1": "mgr1@example.com" });
    const notificationService = { notify: vi.fn(async () => ({ outcome: "sent" as const })) };
    const digestResult = {
      digests: [{ managerUserId: "mgr-1", connectionId: CONN, candidates: [] }],
    };

    await sendManagerDigestNotifications(
      userRepo as never,
      notificationService as never,
      digestResult,
      "2026-08-26",
    );

    expect(notificationService.notify).toHaveBeenCalledTimes(1);
  });

  it("ダイジェストのconnectionIdがNotificationService.notifyのrequestとメールアドレス取得に使われる", async () => {
    const userRepo = makeMockUserRepository({ "mgr-1": "mgr1@example.com" });
    const notificationService = {
      notify: vi.fn(async (_req: unknown) => ({ outcome: "sent" as const })),
    };
    const digestResult = {
      digests: [{ managerUserId: "mgr-1", connectionId: "conn-bbbbb", candidates: [] }],
    };

    await sendManagerDigestNotifications(
      userRepo as never,
      notificationService as never,
      digestResult,
      "2026-08-26",
    );

    const req = notificationService.notify.mock.calls[0]?.[0] as { connectionId: string };
    expect(req.connectionId).toBe("conn-bbbbb");
    expect(userRepo.findMailByUserId).toHaveBeenCalledWith("mgr-1", "conn-bbbbb");
  });

  it("7. 管理者複数人の場合、管理者ごとに1通ずつ呼ばれる", async () => {
    const userRepo = makeMockUserRepository({
      "mgr-1": "mgr1@example.com",
      "mgr-2": "mgr2@example.com",
    });
    const notificationService = { notify: vi.fn(async () => ({ outcome: "sent" as const })) };
    const digestResult = {
      digests: [
        { managerUserId: "mgr-1", connectionId: CONN, candidates: [] },
        { managerUserId: "mgr-2", connectionId: CONN, candidates: [] },
      ],
    };

    const result = await sendManagerDigestNotifications(
      userRepo as never,
      notificationService as never,
      digestResult as never,
      "2026-08-26",
    );

    expect(notificationService.notify).toHaveBeenCalledTimes(2);
    expect(result.sentCount).toBe(2);
  });

  it("8. 管理者のメールアドレスがNULLの場合、failedItemsへ記録される", async () => {
    const userRepo = makeMockUserRepository({ "mgr-1": null });
    const notificationService = {
      notify: vi.fn(async () => ({ outcome: "failed" as const, reason: "invalid_email" as const })),
    };
    const digestResult = {
      digests: [{ managerUserId: "mgr-1", connectionId: CONN, candidates: [] }],
    };

    const result = await sendManagerDigestNotifications(
      userRepo as never,
      notificationService as never,
      digestResult as never,
      "2026-08-26",
    );

    expect(result.failedItems).toEqual([{ managerUserId: "mgr-1", reason: "invalid_email" }]);
  });

  it("9. 1人の管理者への送信失敗が、他の管理者への処理を停止させない", async () => {
    const userRepo = makeMockUserRepository({
      "mgr-1": "mgr1@example.com",
      "mgr-2": "mgr2@example.com",
    });
    const notificationService = {
      notify: vi
        .fn()
        .mockResolvedValueOnce({
          outcome: "failed" as const,
          reason: "email_service_error" as const,
        })
        .mockResolvedValueOnce({ outcome: "sent" as const }),
    };
    const digestResult = {
      digests: [
        { managerUserId: "mgr-1", connectionId: CONN, candidates: [] },
        { managerUserId: "mgr-2", connectionId: CONN, candidates: [] },
      ],
    };

    const result = await sendManagerDigestNotifications(
      userRepo as never,
      notificationService as never,
      digestResult as never,
      "2026-08-26",
    );

    expect(result.failedItems).toHaveLength(1);
    expect(result.sentCount).toBe(1);
  });

  it("10. ManagerDigestの既存内容（候補件数）がNotificationServiceへ正しく渡される", async () => {
    const userRepo = makeMockUserRepository({ "mgr-1": "mgr1@example.com" });
    const notificationService = {
      notify: vi.fn(async (_req: unknown) => ({ outcome: "sent" as const })),
    };
    const { candidateId } = await new InMemoryCandidateRepository().insertSeed(
      makeSeed(),
      enrichment,
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const digestResult = {
      digests: [
        {
          managerUserId: "mgr-1",
          connectionId: CONN,
          candidates: [{ candidateId } as never],
        },
      ],
    };

    await sendManagerDigestNotifications(
      userRepo as never,
      notificationService as never,
      digestResult as never,
      "2026-08-26",
    );

    const call = notificationService.notify.mock.calls[0]?.[0] as unknown as {
      plainText: string;
    };
    expect(call.plainText).toContain("1件");
  });
});

describe("JOB-06：Connection境界", () => {
  const CONN_A = "conn-aaaaaaaa";
  const CONN_B = "conn-bbbbbbbb";

  function makeMockUserRepository() {
    return {
      upsertUser: vi.fn(),
      findDisabledUserIds: vi.fn(async () => []),
      findMailByUserId: vi.fn(
        async (userId: string, _connectionId: string) => `${userId}@example.com`,
      ),
    };
  }

  async function insertVisibleCandidate(
    repo: InMemoryCandidateRepository,
    actorUserId: string,
    connectionId: string,
  ): Promise<number> {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ actorUserId, connectionId }),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      connectionId,
    );
    await repo.updateStatus(candidateId, "visible_to_manager");
    return candidateId;
  }

  it("ケースA/B：各ダイジェストは1on1予定のconnectionIdを持ち、候補は同じConnectionのものだけになる", async () => {
    const candidateRepo = new InMemoryCandidateRepository();
    const orgRepo = new InMemoryOrgRelationRepository();
    const scheduleRepo = new InMemoryOneOnOneScheduleRepository();
    scheduleRepo.add({ managerUserId: "mgr-a", scheduleDate: "2026-08-26", connectionId: CONN_A });
    scheduleRepo.add({ managerUserId: "mgr-b", scheduleDate: "2026-08-26", connectionId: CONN_B });
    for (const [managerUserId, memberUserId, connectionId] of [
      ["mgr-a", "member-a", CONN_A],
      ["mgr-b", "member-b", CONN_B],
    ] as const) {
      orgRepo.add({
        managerUserId,
        memberUserId,
        source: "entra",
        validFrom: "2026-01-01",
        validTo: undefined,
        connectionId, // 関係は各管理者のConnectionに属する
      });
    }
    const idA = await insertVisibleCandidate(candidateRepo, "member-a", CONN_A);
    const idB = await insertVisibleCandidate(candidateRepo, "member-b", CONN_B);
    // 他Connectionの候補（組織関係上はmgr-bの配下と同じuserIdでも、Connectionが異なる）
    await insertVisibleCandidate(candidateRepo, "member-b", CONN_A);

    const result = await runJob06ManagerDigest(
      scheduleRepo,
      orgRepo,
      await candidateRepo.findAll(),
      "2026-08-25T01:00:00Z",
    );

    const digestA = result.digests.find((d) => d.managerUserId === "mgr-a");
    const digestB = result.digests.find((d) => d.managerUserId === "mgr-b");
    expect(digestA?.connectionId).toBe(CONN_A);
    expect(digestA?.candidates.map((c) => c.candidateId)).toEqual([idA]);
    expect(digestB?.connectionId).toBe(CONN_B);
    expect(digestB?.candidates.map((c) => c.candidateId)).toEqual([idB]);
  });

  it("ケースA/B（送信）：通知履歴・メールアドレス取得に、各ダイジェストのconnectionIdが使われる", async () => {
    const userRepo = makeMockUserRepository();
    const notificationService = {
      notify: vi.fn(async (_req: unknown) => ({ outcome: "sent" as const })),
    };

    await sendManagerDigestNotifications(
      userRepo as never,
      notificationService as never,
      {
        digests: [
          { managerUserId: "mgr-a", connectionId: CONN_A, candidates: [] },
          { managerUserId: "mgr-b", connectionId: CONN_B, candidates: [] },
        ],
      },
      "2026-08-26",
    );

    const pairs = notificationService.notify.mock.calls.map((c) => {
      const req = c[0] as { connectionId: string; recipientUserId: string };
      return `${req.connectionId}|${req.recipientUserId}`;
    });
    // ケースD：A側Connection×B側manager のような組は生成されない
    expect(pairs.sort()).toEqual([`${CONN_A}|mgr-a`, `${CONN_B}|mgr-b`].sort());
    expect(userRepo.findMailByUserId).toHaveBeenCalledWith("mgr-a", CONN_A);
    expect(userRepo.findMailByUserId).toHaveBeenCalledWith("mgr-b", CONN_B);
  });

  it("ケースC：Connectionが不明な予定の管理者は、候補を集計せず、送信もしない", async () => {
    const candidateRepo = new InMemoryCandidateRepository();
    const orgRepo = new InMemoryOrgRelationRepository();
    const scheduleRepo = new InMemoryOneOnOneScheduleRepository();
    await scheduleRepo.insertSchedule("mgr-x", "2026-08-26"); // connectionIdなし
    orgRepo.add({
      managerUserId: "mgr-x",
      memberUserId: "member-x",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
      connectionId: CONN, // JOB-06は予定のConnectionの組織関係だけを参照する
    });
    await insertVisibleCandidate(candidateRepo, "member-x", CONN_A);

    const digestResult = await runJob06ManagerDigest(
      scheduleRepo,
      orgRepo,
      await candidateRepo.findAll(),
      "2026-08-25T01:00:00Z",
    );
    expect(digestResult.digests).toEqual([
      { managerUserId: "mgr-x", connectionId: undefined, candidates: [] },
    ]);

    const userRepo = makeMockUserRepository();
    const notificationService = {
      notify: vi.fn(async (_req: unknown) => ({ outcome: "sent" as const })),
    };
    const result = await sendManagerDigestNotifications(
      userRepo as never,
      notificationService as never,
      digestResult,
      "2026-08-26",
    );

    expect(notificationService.notify).not.toHaveBeenCalled();
    expect(userRepo.findMailByUserId).not.toHaveBeenCalled();
    expect(result.failedItems).toEqual([
      { managerUserId: "mgr-x", reason: "connection_id_unknown" },
    ]);
  });

  it("配下メンバーの判定は予定のConnectionの組織関係だけで行い、別Connectionにある同じ管理者の関係は使わない", async () => {
    const candidateRepo = new InMemoryCandidateRepository();
    const orgRepo = new InMemoryOrgRelationRepository();
    const scheduleRepo = new InMemoryOneOnOneScheduleRepository();
    scheduleRepo.add({
      managerUserId: "mgr-shared",
      scheduleDate: "2026-08-26",
      connectionId: CONN_A,
    });
    // 同じmanager userIdの関係が、AとBの両方にある（Bの関係はAの判定に使ってはならない）
    orgRepo.add({
      managerUserId: "mgr-shared",
      memberUserId: "member-a",
      source: "entra",
      validFrom: "2026-01-01",
      connectionId: CONN_A,
    });
    orgRepo.add({
      managerUserId: "mgr-shared",
      memberUserId: "member-only-in-b-relation",
      source: "entra",
      validFrom: "2026-01-01",
      connectionId: CONN_B,
    });
    const idA = await insertVisibleCandidate(candidateRepo, "member-a", CONN_A);
    // Aの候補だが、actorはBの組織関係でしか配下になっていない
    await insertVisibleCandidate(candidateRepo, "member-only-in-b-relation", CONN_A);
    const unscoped = vi.spyOn(orgRepo, "findMemberUserIds");
    const scoped = vi.spyOn(orgRepo, "findMemberUserIdsInConnection");

    const result = await runJob06ManagerDigest(
      scheduleRepo,
      orgRepo,
      await candidateRepo.findAll(),
      "2026-08-25T01:00:00Z",
    );

    expect(result.digests).toHaveLength(1);
    expect(result.digests[0]?.connectionId).toBe(CONN_A);
    expect(result.digests[0]?.candidates.map((c) => c.candidateId)).toEqual([idA]);
    // Connectionで絞り込まない既存のfindMemberUserIdsは、JOB-06から呼ばれない
    expect(unscoped).not.toHaveBeenCalled();
    expect(scoped).toHaveBeenCalledWith(CONN_A, "mgr-shared", "2026-08-25");
  });
});
