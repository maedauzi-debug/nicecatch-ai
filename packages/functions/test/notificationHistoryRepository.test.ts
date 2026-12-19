import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  InMemoryNotificationHistoryRepository,
  AzureSqlNotificationHistoryRepository,
} from "../src/repositories/notificationHistoryRepository";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;

describe("InMemoryNotificationHistoryRepository（Phase 5）", () => {
  let repo: InMemoryNotificationHistoryRepository;

  beforeEach(() => {
    repo = new InMemoryNotificationHistoryRepository();
  });

  it("existsByBusinessKey：該当履歴がなければfalseを返す", async () => {
    const result = await repo.existsByBusinessKey("JOB04_DAILY_NOTIFICATION", "u1", "2026-08-27");
    expect(result).toBe(false);
  });

  it("insertHistory後、同一業務キーでexistsByBusinessKeyがtrueを返す", async () => {
    await repo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:50:00Z",
      },
      CONN,
    );

    const result = await repo.existsByBusinessKey("JOB04_DAILY_NOTIFICATION", "u1", "2026-08-27");
    expect(result).toBe(true);
  });

  it("insertHistory：同一業務キーの二重登録はfalseを返す（重複防止）", async () => {
    const first = await repo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:50:00Z",
      },
      CONN,
    );
    const second = await repo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:55:00Z",
      },
      CONN,
    );

    expect(first).toBe(true);
    expect(second).toBe(false);
  });

  it("異なるbusinessDateなら別履歴として登録できる", async () => {
    await repo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:50:00Z",
      },
      CONN,
    );
    const result = await repo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-28",
        status: "SENT",
        sentAt: "2026-08-28T00:50:00Z",
      },
      CONN,
    );

    expect(result).toBe(true);
  });

  it("異なるrecipientUserIdなら別履歴として登録できる", async () => {
    await repo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:50:00Z",
      },
      CONN,
    );
    const result = await repo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u2",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:50:00Z",
      },
      CONN,
    );

    expect(result).toBe(true);
  });
});

describe("AzureSqlNotificationHistoryRepository（実DB接続なし・SQL呼び出しロジックの検証のみ）", () => {
  function makeMockPool(queryResult: { recordset: unknown[] }) {
    const inputCalls: { name: string; value: unknown }[] = [];
    let queryText = "";
    const request = {
      input: vi.fn((name: string, _type: unknown, value: unknown) => {
        inputCalls.push({ name, value });
        return request;
      }),
      query: vi.fn(async (text: string) => {
        queryText = text;
        return queryResult;
      }),
    };
    const pool = { request: vi.fn(() => request) };
    return { pool, inputCalls, getQueryText: () => queryText };
  }

  it("existsByBusinessKey：業務キー3項目でSELECTする", async () => {
    const { pool, inputCalls, getQueryText } = makeMockPool({ recordset: [{ history_id: 1 }] });
    const repo = new AzureSqlNotificationHistoryRepository(async () => pool as never);

    const result = await repo.existsByBusinessKey("JOB04_DAILY_NOTIFICATION", "u1", "2026-08-27");

    expect(getQueryText()).toContain("FROM T_NOTIFICATION_HISTORY");
    expect(inputCalls).toEqual(
      expect.arrayContaining([
        { name: "notificationType", value: "JOB04_DAILY_NOTIFICATION" },
        { name: "recipientUserId", value: "u1" },
      ]),
    );
    expect(result).toBe(true);
  });

  it("insertHistory：正常時trueを返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlNotificationHistoryRepository(async () => pool as never);

    const result = await repo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:50:00Z",
      },
      CONN,
    );

    expect(result).toBe(true);
  });

  it("insertHistory：INSERT文にconnection_id列とパラメータが含まれる", async () => {
    const { pool, inputCalls, getQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlNotificationHistoryRepository(async () => pool as never);

    await repo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:50:00Z",
      },
      CONN,
    );

    expect(getQueryText()).toContain(
      "INSERT INTO T_NOTIFICATION_HISTORY " +
        "(connection_id, notification_type, recipient_user_id, business_date, status, sent_at) " +
        "VALUES (@connectionId, @notificationType, @recipientUserId, @businessDate, @status, @sentAt)",
    );
    expect(inputCalls).toEqual(expect.arrayContaining([{ name: "connectionId", value: CONN }]));
  });

  it("insertHistory：UNIQUE制約違反（2627）時、falseを返す（エラーを外に投げない）", async () => {
    const request = {
      input: vi.fn(function (this: unknown) {
        return this;
      }),
      query: vi.fn(async () => {
        const err = new Error("Violation of UNIQUE KEY constraint") as Error & { number: number };
        err.number = 2627;
        throw err;
      }),
    };
    const pool = { request: vi.fn(() => request) };
    const repo = new AzureSqlNotificationHistoryRepository(async () => pool as never);

    const result = await repo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:50:00Z",
      },
      CONN,
    );

    expect(result).toBe(false);
  });

  it("insertHistory：UNIQUE制約違反以外のエラーはそのまま伝播する", async () => {
    const request = {
      input: vi.fn(function (this: unknown) {
        return this;
      }),
      query: vi.fn(async () => {
        throw new Error("接続タイムアウト等の想定外エラー");
      }),
    };
    const pool = { request: vi.fn(() => request) };
    const repo = new AzureSqlNotificationHistoryRepository(async () => pool as never);

    await expect(
      repo.insertHistory(
        {
          notificationType: "JOB04_DAILY_NOTIFICATION",
          recipientUserId: "u1",
          businessDate: "2026-08-27",
          status: "SENT",
          sentAt: "2026-08-27T00:50:00Z",
        },
        CONN,
      ),
    ).rejects.toThrow("接続タイムアウト等の想定外エラー");
  });
});
