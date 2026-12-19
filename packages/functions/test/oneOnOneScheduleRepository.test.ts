import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  InMemoryOneOnOneScheduleRepository,
  AzureSqlOneOnOneScheduleRepository,
} from "../src/repositories/oneOnOneScheduleRepository";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;

describe("InMemoryOneOnOneScheduleRepository.findManagersByScheduleDate", () => {
  let repo: InMemoryOneOnOneScheduleRepository;

  beforeEach(() => {
    repo = new InMemoryOneOnOneScheduleRepository();
  });

  it("指定日に予定がある管理者を、予定のconnectionIdと組で返す", async () => {
    repo.add({ managerUserId: "mgr-1", scheduleDate: "2026-08-26", connectionId: CONN });

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toEqual([{ managerUserId: "mgr-1", connectionId: CONN }]);
  });

  it("指定日以外の予定は含まれない", async () => {
    repo.add({ managerUserId: "mgr-1", scheduleDate: "2026-08-25", connectionId: CONN });
    repo.add({ managerUserId: "mgr-2", scheduleDate: "2026-08-26", connectionId: CONN });

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toEqual([{ managerUserId: "mgr-2", connectionId: CONN }]);
  });

  it("該当する予定がない場合、空配列を返す", async () => {
    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toEqual([]);
  });

  it("同一管理者・同一Connectionが同日に複数予定を持つ場合、重複を除去して1件だけ返す", async () => {
    repo.add({ managerUserId: "mgr-1", scheduleDate: "2026-08-26", connectionId: CONN });
    repo.add({ managerUserId: "mgr-1", scheduleDate: "2026-08-26", connectionId: CONN });

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toEqual([{ managerUserId: "mgr-1", connectionId: CONN }]);
  });

  it("複数管理者の予定を正しく返す", async () => {
    repo.add({ managerUserId: "mgr-1", scheduleDate: "2026-08-26", connectionId: CONN });
    repo.add({ managerUserId: "mgr-2", scheduleDate: "2026-08-26", connectionId: CONN });

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toHaveLength(2);
    expect(result).toEqual(
      expect.arrayContaining([
        { managerUserId: "mgr-1", connectionId: CONN },
        { managerUserId: "mgr-2", connectionId: CONN },
      ]),
    );
  });
});

describe("AzureSqlOneOnOneScheduleRepository（実DB接続なし・SQL呼び出しロジックの検証のみ）", () => {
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

  it("schedule_date = @scheduleDateの単一条件でSELECTし、(managerUserId, connectionId)の配列へ変換する", async () => {
    const { pool, inputCalls, getQueryText } = makeMockPool({
      recordset: [
        { connection_id: CONN, manager_user_id: "mgr-1" },
        { connection_id: CONN, manager_user_id: "mgr-2" },
      ],
    });
    const repo = new AzureSqlOneOnOneScheduleRepository(async () => pool as never);

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(getQueryText()).toContain("FROM T_ONE_ON_ONE_SCHEDULE");
    expect(getQueryText()).toContain("schedule_date = @scheduleDate");
    expect(inputCalls).toEqual(
      expect.arrayContaining([{ name: "scheduleDate", value: new Date("2026-08-26") }]),
    );
    expect(result).toEqual([
      { managerUserId: "mgr-1", connectionId: CONN },
      { managerUserId: "mgr-2", connectionId: CONN },
    ]);
  });

  it("該当なしの場合、空配列を返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlOneOnOneScheduleRepository(async () => pool as never);

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toEqual([]);
  });

  it("同一(connection_id, manager_user_id)が複数レコードにまたがる場合、重複を除去する", async () => {
    const { pool } = makeMockPool({
      recordset: [
        { connection_id: CONN, manager_user_id: "mgr-1" },
        { connection_id: CONN, manager_user_id: "mgr-1" },
      ],
    });
    const repo = new AzureSqlOneOnOneScheduleRepository(async () => pool as never);

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toEqual([{ managerUserId: "mgr-1", connectionId: CONN }]);
  });

  it("同一manager_user_idでもconnection_idが異なる行は、別の管理者として残す（Connection境界）", async () => {
    const { pool } = makeMockPool({
      recordset: [
        { connection_id: CONN, manager_user_id: "mgr-1" },
        { connection_id: "conn-bbbbbbbb", manager_user_id: "mgr-1" },
      ],
    });
    const repo = new AzureSqlOneOnOneScheduleRepository(async () => pool as never);

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toEqual([
      { managerUserId: "mgr-1", connectionId: CONN },
      { managerUserId: "mgr-1", connectionId: "conn-bbbbbbbb" },
    ]);
  });
});

describe("findManagersByScheduleDate（予定のConnectionと組で返す）", () => {
  const CONN_B = "conn-bbbbbbbb";

  it("InMemory：管理者IDと予定のconnectionIdを組で返す", async () => {
    const repo = new InMemoryOneOnOneScheduleRepository();
    repo.add({ managerUserId: "mgr-a", scheduleDate: "2026-08-26", connectionId: CONN });
    repo.add({ managerUserId: "mgr-b", scheduleDate: "2026-08-26", connectionId: CONN_B });
    repo.add({ managerUserId: "mgr-x", scheduleDate: "2026-08-27", connectionId: CONN });

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toEqual(
      expect.arrayContaining([
        { managerUserId: "mgr-a", connectionId: CONN },
        { managerUserId: "mgr-b", connectionId: CONN_B },
      ]),
    );
    expect(result).toHaveLength(2);
  });

  it("InMemory：同一(connectionId, managerUserId)は1件に、Connectionが異なれば別件になる", async () => {
    const repo = new InMemoryOneOnOneScheduleRepository();
    await repo.insertSchedule("mgr-1", "2026-08-26", CONN);
    await repo.insertSchedule("mgr-1", "2026-08-26", CONN);
    await repo.insertSchedule("mgr-1", "2026-08-26", CONN_B);

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toHaveLength(2);
    expect(result).toEqual(
      expect.arrayContaining([
        { managerUserId: "mgr-1", connectionId: CONN },
        { managerUserId: "mgr-1", connectionId: CONN_B },
      ]),
    );
  });

  it("InMemory：connectionIdなしで登録された予定は、connectionId未設定として返す（推測しない）", async () => {
    const repo = new InMemoryOneOnOneScheduleRepository();
    await repo.insertSchedule("mgr-1", "2026-08-26");

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(result).toEqual([{ managerUserId: "mgr-1", connectionId: undefined }]);
  });

  it("Azure SQL：connection_idとmanager_user_idをSELECTし、組で返す", async () => {
    const inputCalls: { name: string; value: unknown }[] = [];
    let queryText = "";
    const request = {
      input: vi.fn((name: string, _type: unknown, value: unknown) => {
        inputCalls.push({ name, value });
        return request;
      }),
      query: vi.fn(async (text: string) => {
        queryText = text;
        return {
          recordset: [
            { connection_id: CONN_B, manager_user_id: "mgr-b" },
            { connection_id: CONN_B, manager_user_id: "mgr-b" },
            { connection_id: CONN, manager_user_id: "mgr-a" },
          ],
        };
      }),
    };
    const pool = { request: vi.fn(() => request) };
    const repo = new AzureSqlOneOnOneScheduleRepository(async () => pool as never);

    const result = await repo.findManagersByScheduleDate("2026-08-26");

    expect(queryText).toContain("SELECT connection_id, manager_user_id FROM T_ONE_ON_ONE_SCHEDULE");
    expect(queryText).toContain("schedule_date = @scheduleDate");
    expect(inputCalls).toEqual([{ name: "scheduleDate", value: new Date("2026-08-26") }]);
    expect(result).toEqual([
      { managerUserId: "mgr-b", connectionId: CONN_B },
      { managerUserId: "mgr-a", connectionId: CONN },
    ]);
  });
});

describe("insertSchedule（1on1予定登録）", () => {
  it("InMemory：登録後、findManagersByScheduleDateで取得できる", async () => {
    const repo = new InMemoryOneOnOneScheduleRepository();

    await repo.insertSchedule("mgr-1", "2026-08-27", CONN);
    const result = await repo.findManagersByScheduleDate("2026-08-27");

    expect(result).toEqual([{ managerUserId: "mgr-1", connectionId: CONN }]);
  });

  it("InMemory：同一管理者・同一日に複数回登録できる（UNIQUE制約なし、Q2=A確定）", async () => {
    const repo = new InMemoryOneOnOneScheduleRepository();

    await repo.insertSchedule("mgr-1", "2026-08-27", CONN);
    await repo.insertSchedule("mgr-1", "2026-08-27", CONN);
    const result = await repo.findManagersByScheduleDate("2026-08-27");

    // findManagersByScheduleDate自体は(connectionId, managerUserId)で重複除去して返す仕様だが、
    // 2回目の登録がエラーにならず受け付けられることを確認する。
    expect(result).toEqual([{ managerUserId: "mgr-1", connectionId: CONN }]);
  });

  it("Azure SQL：INSERT文がconnection_id・manager_user_id・schedule_dateで構成される", async () => {
    const inputCalls: { name: string; value: unknown }[] = [];
    const request = {
      input: vi.fn((name: string, _type: unknown, value: unknown) => {
        inputCalls.push({ name, value });
        return request;
      }),
      query: vi.fn(async () => ({ recordset: [] })),
    };
    const pool = { request: vi.fn(() => request) };
    const repo = new AzureSqlOneOnOneScheduleRepository(async () => pool as never);

    await repo.insertSchedule("mgr-1", "2026-08-27", CONN);

    expect(request.query).toHaveBeenCalledWith(
      expect.stringContaining(
        "INSERT INTO T_ONE_ON_ONE_SCHEDULE (connection_id, manager_user_id, schedule_date) " +
          "VALUES (@connectionId, @managerUserId, @scheduleDate)",
      ),
    );
    expect(inputCalls).toEqual(
      expect.arrayContaining([
        { name: "connectionId", value: CONN },
        { name: "managerUserId", value: "mgr-1" },
      ]),
    );
  });
});
