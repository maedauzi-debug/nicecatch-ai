import { describe, it, expect, vi } from "vitest";
import {
  groupCandidatesForDailyNotification,
  runJob04DailyNotification,
} from "../src/jobs/job04DailyNotification";
import { NotificationService } from "../src/lib/notificationService";
import type {
  NotificationHistoryRecord,
  NotificationHistoryRepository,
} from "../src/repositories/notificationHistoryRepository";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;
const CONN_A = "conn-aaaaaaaa";
const CONN_B = "conn-bbbbbbbb";

describe("groupCandidatesForDailyNotification", () => {
  it("同一対象者の複数候補は1件の通知バッチにまとめられる（レビューで修正した設計）", () => {
    const batches = groupCandidatesForDailyNotification([
      { candidateId: 1, actorUserId: "u1", connectionId: CONN },
      { candidateId: 2, actorUserId: "u1", connectionId: CONN },
      { candidateId: 3, actorUserId: "u1", connectionId: CONN },
    ]);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.recipientUserId).toBe("u1");
    expect(batches[0]?.candidateIds.sort()).toEqual([1, 2, 3]);
  });

  it("対象者が異なれば別々の通知バッチになる", () => {
    const batches = groupCandidatesForDailyNotification([
      { candidateId: 1, actorUserId: "u1", connectionId: CONN },
      { candidateId: 2, actorUserId: "u2", connectionId: CONN },
    ]);
    expect(batches).toHaveLength(2);
  });

  it("候補が0件なら通知バッチも0件（通知を送らない）", () => {
    expect(groupCandidatesForDailyNotification([])).toEqual([]);
  });

  it("1人に1件のみの場合も正しくバッチ化される", () => {
    const batches = groupCandidatesForDailyNotification([
      { candidateId: 1, actorUserId: "u1", connectionId: CONN },
    ]);
    expect(batches).toEqual([{ connectionId: CONN, recipientUserId: "u1", candidateIds: [1] }]);
  });

  it("同じuserIdでもConnectionが異なれば別の通知バッチになる（M_USERの主キーは(connection_id, user_id)）", () => {
    const batches = groupCandidatesForDailyNotification([
      { candidateId: 1, actorUserId: "u1", connectionId: CONN_A },
      { candidateId: 2, actorUserId: "u1", connectionId: CONN_B },
    ]);
    expect(batches).toEqual(
      expect.arrayContaining([
        { connectionId: CONN_A, recipientUserId: "u1", candidateIds: [1] },
        { connectionId: CONN_B, recipientUserId: "u1", candidateIds: [2] },
      ]),
    );
    expect(batches).toHaveLength(2);
  });
});

describe("runJob04DailyNotification（Phase 6）", () => {
  function makeMockUserRepository(mailByUserId: Record<string, string | null>) {
    return {
      upsertUser: vi.fn(),
      findDisabledUserIds: vi.fn(async () => []),
      findMailByUserId: vi.fn(
        async (userId: string, _connectionId: string) => mailByUserId[userId] ?? null,
      ),
    };
  }

  it("1. 通知対象が1件の場合、NotificationServiceが1回呼ばれる", async () => {
    const userRepo = makeMockUserRepository({ u1: "u1@example.com" });
    const notificationService = { notify: vi.fn(async () => ({ outcome: "sent" as const })) };

    await runJob04DailyNotification(
      userRepo as never,
      notificationService as never,
      [{ candidateId: 1, actorUserId: "u1", connectionId: CONN }],
      "2026-08-27",
    );

    expect(notificationService.notify).toHaveBeenCalledTimes(1);
  });

  it("2. 通知対象が複数件の場合、各通知対象に対して正しく呼ばれる", async () => {
    const userRepo = makeMockUserRepository({ u1: "u1@example.com", u2: "u2@example.com" });
    const notificationService = { notify: vi.fn(async () => ({ outcome: "sent" as const })) };

    const result = await runJob04DailyNotification(
      userRepo as never,
      notificationService as never,
      [
        { candidateId: 1, actorUserId: "u1", connectionId: CONN },
        { candidateId: 2, actorUserId: "u2", connectionId: CONN },
      ],
      "2026-08-27",
    );

    expect(notificationService.notify).toHaveBeenCalledTimes(2);
    expect(result.sentCount).toBe(2);
  });

  it("3. recipientEmailがNULLの場合、NotificationServiceの失敗結果がfailedItemsへ正しく反映される", async () => {
    const userRepo = makeMockUserRepository({ u1: null });
    const notificationService = {
      notify: vi.fn(async () => ({ outcome: "failed" as const, reason: "invalid_email" as const })),
    };

    const result = await runJob04DailyNotification(
      userRepo as never,
      notificationService as never,
      [{ candidateId: 1, actorUserId: "u1", connectionId: CONN }],
      "2026-08-27",
    );

    // failedItemsに原因追跡用の項目が増えた。
    // reasonは従来どおり。invalid_emailはerrorInfoを伴わないためundefinedになり、
    // どの候補の通知だったかを示すcandidateIdsは常に設定される。
    expect(result.failedItems).toEqual([
      {
        recipientUserId: "u1",
        reason: "invalid_email",
        errorKind: undefined,
        httpStatus: undefined,
        errorCode: undefined,
        requestId: undefined,
        historyWriteFailed: undefined,
        candidateIds: [1],
      },
    ]);
  });

  it("4. NotificationServiceが送信失敗を返した場合、JOB全体を停止せずfailedItemsへ記録する", async () => {
    const userRepo = makeMockUserRepository({ u1: "u1@example.com", u2: "u2@example.com" });
    const notificationService = {
      notify: vi
        .fn()
        .mockResolvedValueOnce({
          outcome: "failed" as const,
          reason: "email_service_error" as const,
        })
        .mockResolvedValueOnce({ outcome: "sent" as const }),
    };

    const result = await runJob04DailyNotification(
      userRepo as never,
      notificationService as never,
      [
        { candidateId: 1, actorUserId: "u1", connectionId: CONN },
        { candidateId: 2, actorUserId: "u2", connectionId: CONN },
      ],
      "2026-08-27",
    );

    expect(result.failedItems).toHaveLength(1);
    expect(result.sentCount).toBe(1);
  });

  it("5. NotificationServiceが重複スキップを返した場合、JOB結果が既存設計と矛盾しない", async () => {
    const userRepo = makeMockUserRepository({ u1: "u1@example.com" });
    const notificationService = {
      notify: vi.fn(async () => ({ outcome: "skipped_duplicate" as const })),
    };

    const result = await runJob04DailyNotification(
      userRepo as never,
      notificationService as never,
      [{ candidateId: 1, actorUserId: "u1", connectionId: CONN }],
      "2026-08-27",
    );

    expect(result.skippedDuplicateCount).toBe(1);
    expect(result.failedItems).toEqual([]);
  });
});

describe("runJob04DailyNotification：Connection境界", () => {
  function makeMockUserRepository() {
    return {
      upsertUser: vi.fn(),
      findDisabledUserIds: vi.fn(async () => []),
      findMailByUserId: vi.fn(
        async (userId: string, _connectionId: string) => `${userId}@example.com`,
      ),
    };
  }

  it("ケースA：B側候補は、通知・メールアドレス取得ともB側connectionIdで処理される", async () => {
    const userRepo = makeMockUserRepository();
    const notificationService = {
      notify: vi.fn(async (_req: unknown) => ({ outcome: "sent" as const })),
    };

    await runJob04DailyNotification(
      userRepo as never,
      notificationService as never,
      [{ candidateId: 9, actorUserId: "user-b", connectionId: CONN_B }],
      "2026-09-25",
    );

    const req = notificationService.notify.mock.calls[0]?.[0] as {
      connectionId: string;
      recipientUserId: string;
    };
    expect(req.connectionId).toBe(CONN_B);
    expect(req.recipientUserId).toBe("user-b");
    expect(userRepo.findMailByUserId).toHaveBeenCalledWith("user-b", CONN_B);
  });

  it("ケースB：A側候補は、A側connectionIdで処理される", async () => {
    const userRepo = makeMockUserRepository();
    const notificationService = {
      notify: vi.fn(async (_req: unknown) => ({ outcome: "sent" as const })),
    };

    await runJob04DailyNotification(
      userRepo as never,
      notificationService as never,
      [{ candidateId: 1, actorUserId: "user-a", connectionId: CONN_A }],
      "2026-09-25",
    );

    const req = notificationService.notify.mock.calls[0]?.[0] as { connectionId: string };
    expect(req.connectionId).toBe(CONN_A);
    expect(userRepo.findMailByUserId).toHaveBeenCalledWith("user-a", CONN_A);
  });

  it("ケースC：connectionIdが不明な候補は、Connectionを推測して送信せずfailedItemsへ記録する", async () => {
    const userRepo = makeMockUserRepository();
    const notificationService = {
      notify: vi.fn(async (_req: unknown) => ({ outcome: "sent" as const })),
    };

    const result = await runJob04DailyNotification(
      userRepo as never,
      notificationService as never,
      [
        { candidateId: 1, actorUserId: "user-x", connectionId: undefined },
        { candidateId: 2, actorUserId: "user-x", connectionId: undefined },
        { candidateId: 3, actorUserId: "user-b", connectionId: CONN_B },
      ],
      "2026-09-25",
    );

    expect(notificationService.notify).toHaveBeenCalledTimes(1);
    const req = notificationService.notify.mock.calls[0]?.[0] as { recipientUserId: string };
    expect(req.recipientUserId).toBe("user-b");
    expect(userRepo.findMailByUserId).not.toHaveBeenCalledWith("user-x", expect.anything());
    expect(result.failedItems).toEqual([
      { recipientUserId: "user-x", reason: "connection_id_unknown" },
    ]);
    expect(result.sentCount).toBe(1);
  });

  it("ケースD：A・Bの候補が混在しても、各recipientは自分の候補のconnectionIdとだけ組になる", async () => {
    const userRepo = makeMockUserRepository();
    const notificationService = {
      notify: vi.fn(async (_req: unknown) => ({ outcome: "sent" as const })),
    };

    await runJob04DailyNotification(
      userRepo as never,
      notificationService as never,
      [
        { candidateId: 1, actorUserId: "user-a", connectionId: CONN_A },
        { candidateId: 9, actorUserId: "user-b", connectionId: CONN_B },
        { candidateId: 10, actorUserId: "user-b2", connectionId: CONN_B },
      ],
      "2026-09-25",
    );

    const pairs = notificationService.notify.mock.calls.map((c) => {
      const req = c[0] as { connectionId: string; recipientUserId: string };
      return `${req.connectionId}|${req.recipientUserId}`;
    });
    expect(pairs.sort()).toEqual(
      [`${CONN_A}|user-a`, `${CONN_B}|user-b`, `${CONN_B}|user-b2`].sort(),
    );
  });

  it("FK_NOTIFICATION_HISTORY_RECIPIENT相当の制約下で、B側候補の履歴書き込みが違反しない（障害の再発防止）", async () => {
    // T_NOTIFICATION_HISTORY → M_USER(connection_id, user_id) の複合FKを模した履歴Repository。
    // M_USERに存在しない(connection_id, recipient_user_id)の組はINSERT時に失敗させる。
    const mUserKeys = new Set([`${CONN_A}|user-a`, `${CONN_B}|user-b`]);
    const written: { record: NotificationHistoryRecord; connectionId: string }[] = [];
    const historyRepository: NotificationHistoryRepository = {
      existsByBusinessKey: vi.fn(async () => false),
      insertHistory: vi.fn(async (record: NotificationHistoryRecord, connectionId: string) => {
        if (!mUserKeys.has(`${connectionId}|${record.recipientUserId}`)) {
          throw new Error("FK_NOTIFICATION_HISTORY_RECIPIENT violation");
        }
        written.push({ record, connectionId });
        return true;
      }),
    };
    const emailService = { send: vi.fn(async () => ({ id: "mail-1", status: "Succeeded" })) };
    const notificationService = new NotificationService(emailService as never, historyRepository);

    // 模擬FK自体が、旧実装の組（A固定×B側recipient）を拒否することの確認
    await expect(
      historyRepository.insertHistory(
        {
          notificationType: "JOB04_DAILY_NOTIFICATION",
          recipientUserId: "user-b",
          businessDate: "2026-09-25",
          status: "SENT",
          sentAt: "2026-09-25T16:40:00Z",
        },
        CONN_A,
      ),
    ).rejects.toThrow("FK_NOTIFICATION_HISTORY_RECIPIENT");

    const result = await runJob04DailyNotification(
      makeMockUserRepository() as never,
      notificationService,
      [
        { candidateId: 9, actorUserId: "user-b", connectionId: CONN_B },
        { candidateId: 1, actorUserId: "user-a", connectionId: CONN_A },
      ],
      "2026-09-25",
    );

    expect(result.failedItems).toEqual([]);
    expect(result.sentCount).toBe(2);
    expect(written.map((w) => `${w.connectionId}|${w.record.recipientUserId}`).sort()).toEqual(
      [`${CONN_A}|user-a`, `${CONN_B}|user-b`].sort(),
    );
  });
});
