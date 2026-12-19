import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  InMemoryUserRepository,
  AzureSqlUserRepository,
  type EntraUserRecord,
} from "../src/repositories/userRepository";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;

function user(overrides: Partial<EntraUserRecord> = {}): EntraUserRecord {
  return {
    userId: "u1",
    displayName: "山田 太郎",
    isGuest: false,
    accountEnabled: true,
    mail: null,
    ...overrides,
  };
}

describe("upsertUser（M_USERへの新規作成・更新）", () => {
  let repo: InMemoryUserRepository;
  beforeEach(() => {
    repo = new InMemoryUserRepository();
  });

  it("存在しないuser_idの場合、新規作成される", async () => {
    await repo.upsertUser(user({ userId: "u1" }), "2026-08-20T00:50:00Z", CONN);
    const disabled = await repo.findDisabledUserIds();
    expect(disabled).toEqual([]); // accountEnabled:true のデフォルトのため空のはず
  });

  it("既存のuser_idの場合、既存レコードが更新される（重複作成されない）", async () => {
    await repo.upsertUser(
      user({ userId: "u1", accountEnabled: true }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    await repo.upsertUser(
      user({ userId: "u1", accountEnabled: false }),
      "2026-08-20T00:51:00Z",
      CONN,
    );
    const disabled = await repo.findDisabledUserIds();
    expect(disabled).toEqual(["u1"]);
  });

  it("displayNameが更新される", async () => {
    await repo.upsertUser(
      user({ userId: "u1", displayName: "旧名前" }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    await repo.upsertUser(
      user({ userId: "u1", displayName: "新名前", accountEnabled: false }),
      "2026-08-20T00:51:00Z",
      CONN,
    );
    const internal = (repo as unknown as { users: Map<string, EntraUserRecord> }).users;
    expect(internal.get("u1")?.displayName).toBe("新名前");
  });

  it("isGuestが更新される", async () => {
    await repo.upsertUser(user({ userId: "u1", isGuest: false }), "2026-08-20T00:50:00Z", CONN);
    await repo.upsertUser(user({ userId: "u1", isGuest: true }), "2026-08-20T00:51:00Z", CONN);
    const internal = (repo as unknown as { users: Map<string, EntraUserRecord> }).users;
    expect(internal.get("u1")?.isGuest).toBe(true);
  });

  it("3. mailありのユーザーを保存できる（Phase 2）", async () => {
    await repo.upsertUser(
      user({ userId: "u1", mail: "yamada@example.com" }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    const internal = (repo as unknown as { users: Map<string, EntraUserRecord> }).users;
    expect(internal.get("u1")?.mail).toBe("yamada@example.com");
  });

  it("4. mailなし/nullのユーザーを保存できる（Phase 2）", async () => {
    await repo.upsertUser(user({ userId: "u1", mail: null }), "2026-08-20T00:50:00Z", CONN);
    const internal = (repo as unknown as { users: Map<string, EntraUserRecord> }).users;
    expect(internal.get("u1")?.mail).toBeNull();
  });

  it("5. mail以外の既存属性を壊さずmailだけ更新できる（Phase 2）", async () => {
    await repo.upsertUser(
      user({
        userId: "u1",
        displayName: "山田 太郎",
        isGuest: false,
        accountEnabled: true,
        mail: null,
      }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    await repo.upsertUser(
      user({
        userId: "u1",
        displayName: "山田 太郎",
        isGuest: false,
        accountEnabled: true,
        mail: "yamada@example.com",
      }),
      "2026-08-20T00:51:00Z",
      CONN,
    );
    const internal = (repo as unknown as { users: Map<string, EntraUserRecord> }).users;
    expect(internal.get("u1")?.mail).toBe("yamada@example.com");
    expect(internal.get("u1")?.displayName).toBe("山田 太郎");
    expect(internal.get("u1")?.isGuest).toBe(false);
    expect(internal.get("u1")?.accountEnabled).toBe(true);
  });

  it("accountEnabledが更新される", async () => {
    await repo.upsertUser(
      user({ userId: "u1", accountEnabled: true }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    let disabled = await repo.findDisabledUserIds();
    expect(disabled).toEqual([]);

    await repo.upsertUser(
      user({ userId: "u1", accountEnabled: false }),
      "2026-08-20T00:51:00Z",
      CONN,
    );
    disabled = await repo.findDisabledUserIds();
    expect(disabled).toEqual(["u1"]);
  });

  it("syncedAtが引数で渡した値になる", async () => {
    await repo.upsertUser(user({ userId: "u1" }), "2026-08-20T00:50:00Z", CONN);
    const internal = (repo as unknown as { users: Map<string, { syncedAt: string }> }).users;
    expect(internal.get("u1")?.syncedAt).toBe("2026-08-20T00:50:00Z");
  });

  it("重要：同じ入力を複数回実行しても重複レコードが作成されない（冪等性）", async () => {
    await repo.upsertUser(
      user({ userId: "u1", accountEnabled: false }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    await repo.upsertUser(
      user({ userId: "u1", accountEnabled: false }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    await repo.upsertUser(
      user({ userId: "u1", accountEnabled: false }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    const disabled = await repo.findDisabledUserIds();
    expect(disabled).toEqual(["u1"]); // 3回実行しても1件のみ
  });

  it("再実行：同一ユーザーを異なる同期日時で複数回upsertしても、最新の値が反映される", async () => {
    await repo.upsertUser(
      user({ userId: "u1", displayName: "1回目" }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    await repo.upsertUser(
      user({ userId: "u1", displayName: "2回目" }),
      "2026-08-21T00:50:00Z",
      CONN,
    );
    const internal = (
      repo as unknown as { users: Map<string, EntraUserRecord & { syncedAt: string }> }
    ).users;
    expect(internal.get("u1")?.displayName).toBe("2回目");
    expect(internal.get("u1")?.syncedAt).toBe("2026-08-21T00:50:00Z");
  });
});

describe("findDisabledUserIds（JOB-07向け：account_enabled=false検知）", () => {
  let repo: InMemoryUserRepository;
  beforeEach(() => {
    repo = new InMemoryUserRepository();
  });

  it("account_enabled=falseのユーザーだけが返る", async () => {
    await repo.upsertUser(
      user({ userId: "u1", accountEnabled: false }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    const result = await repo.findDisabledUserIds();
    expect(result).toEqual(["u1"]);
  });

  it("account_enabled=trueのユーザーは返らない", async () => {
    await repo.upsertUser(
      user({ userId: "u1", accountEnabled: true }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    const result = await repo.findDisabledUserIds();
    expect(result).toEqual([]);
  });

  it("複数ユーザーが存在する場合、該当する全ユーザーが返る", async () => {
    await repo.upsertUser(
      user({ userId: "u1", accountEnabled: false }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    await repo.upsertUser(
      user({ userId: "u2", accountEnabled: true }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    await repo.upsertUser(
      user({ userId: "u3", accountEnabled: false }),
      "2026-08-20T00:50:00Z",
      CONN,
    );
    const result = await repo.findDisabledUserIds();
    expect(result.sort()).toEqual(["u1", "u3"]);
  });

  it("該当ユーザーが存在しない場合、空配列が返る", async () => {
    const result = await repo.findDisabledUserIds();
    expect(result).toEqual([]);
  });
});

describe("findGuestUserIds（JOB-01向け：is_guest=true検知）", () => {
  let repo: InMemoryUserRepository;
  beforeEach(() => {
    repo = new InMemoryUserRepository();
  });

  it("is_guest=trueのユーザーだけが返る", async () => {
    await repo.upsertUser(user({ userId: "u1", isGuest: true }), "2026-08-20T00:50:00Z", CONN);
    const result = await repo.findGuestUserIds();
    expect(result).toEqual(["u1"]);
  });

  it("is_guest=falseのユーザーは返らない", async () => {
    await repo.upsertUser(user({ userId: "u1", isGuest: false }), "2026-08-20T00:50:00Z", CONN);
    const result = await repo.findGuestUserIds();
    expect(result).toEqual([]);
  });

  it("複数ユーザーが存在する場合、ゲストのみが返る", async () => {
    await repo.upsertUser(user({ userId: "u1", isGuest: true }), "2026-08-20T00:50:00Z", CONN);
    await repo.upsertUser(user({ userId: "u2", isGuest: false }), "2026-08-20T00:50:00Z", CONN);
    await repo.upsertUser(user({ userId: "u3", isGuest: true }), "2026-08-20T00:50:00Z", CONN);
    const result = await repo.findGuestUserIds();
    expect(result.sort()).toEqual(["u1", "u3"]);
  });

  it("該当ユーザーが存在しない場合、空配列が返る", async () => {
    const result = await repo.findGuestUserIds();
    expect(result).toEqual([]);
  });
});

describe("AzureSqlUserRepository（実DB接続なし・SQL呼び出しロジックの検証のみ）", () => {
  /**
   * mssqlのConnectionPool.request()が返すチェーン（.input().input().query()）を模した
   * 最小限のモック。実際のAzure SQLへは接続しない（channelFetchStatusRepository.test.ts
   * と同じパターン）。
   */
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

  it("upsertUser：MERGE文でUPSERT相当の呼び出しを行い、全パラメータが正しく渡る", async () => {
    const { pool, inputCalls, getQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlUserRepository(async () => pool as never);

    await repo.upsertUser(
      { userId: "u1", displayName: "山田 太郎", isGuest: false, accountEnabled: true, mail: null },
      "2026-08-20T00:50:00Z",
      CONN,
    );

    expect(getQueryText()).toContain("MERGE M_USER");
    expect(getQueryText()).toContain("WHEN MATCHED THEN UPDATE");
    expect(getQueryText()).toContain("WHEN NOT MATCHED THEN INSERT");
    expect(inputCalls).toEqual(
      expect.arrayContaining([
        { name: "userId", value: "u1" },
        { name: "displayName", value: "山田 太郎" },
        { name: "isGuest", value: false },
        { name: "accountEnabled", value: true },
        { name: "mail", value: null },
      ]),
    );
    // syncedAtはRepository内部で生成せず、呼び出し元から渡された値をそのままDateに変換して渡す
    const syncedAtInput = inputCalls.find((c) => c.name === "syncedAt");
    expect(syncedAtInput?.value).toEqual(new Date("2026-08-20T00:50:00Z"));
  });

  it("upsertUser：新規INSERT経路にconnection_id列が含まれ、connectionIdが渡る", async () => {
    const { pool, inputCalls, getQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlUserRepository(async () => pool as never);

    await repo.upsertUser(
      { userId: "u1", displayName: "山田 太郎", isGuest: false, accountEnabled: true, mail: null },
      "2026-08-20T00:50:00Z",
      CONN,
    );

    expect(getQueryText()).toContain(
      "WHEN NOT MATCHED THEN INSERT (connection_id, user_id, display_name, is_guest, account_enabled, mail, synced_at)",
    );
    expect(getQueryText()).toContain(
      "VALUES (@connectionId, @userId, @displayName, @isGuest, @accountEnabled, @mail, @syncedAt)",
    );
    expect(inputCalls).toEqual(expect.arrayContaining([{ name: "connectionId", value: CONN }]));
  });

  it("upsertUser：既存ユーザーのUPDATE経路（WHEN MATCHED）とON句は変更されていない", async () => {
    const { pool, getQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlUserRepository(async () => pool as never);

    await repo.upsertUser(
      { userId: "u1", displayName: "山田 太郎", isGuest: false, accountEnabled: true, mail: null },
      "2026-08-20T00:50:00Z",
      CONN,
    );

    // MATCHED側のSET句（列・順序）は、connection_id対応前から変わっていない
    expect(getQueryText()).toContain(
      "WHEN MATCHED THEN UPDATE SET display_name = @displayName, is_guest = @isGuest, " +
        "account_enabled = @accountEnabled, mail = @mail, synced_at = @syncedAt ",
    );
    expect(getQueryText()).toContain("ON target.user_id = source.user_id ");
    // UPDATE側にconnection_idを含めていない
    const matchedClause = getQueryText()
      .split("WHEN MATCHED THEN")[1]
      ?.split("WHEN NOT MATCHED")[0];
    expect(matchedClause).not.toContain("connection_id");
  });

  it("upsertUser：mailありの場合、mailパラメータが正しく渡る（Phase 2）", async () => {
    const { pool, inputCalls, getQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlUserRepository(async () => pool as never);

    await repo.upsertUser(
      {
        userId: "u1",
        displayName: "山田 太郎",
        isGuest: false,
        accountEnabled: true,
        mail: "yamada@example.com",
      },
      "2026-08-20T00:50:00Z",
      CONN,
    );

    expect(getQueryText()).toContain("mail = @mail");
    expect(inputCalls).toEqual(
      expect.arrayContaining([{ name: "mail", value: "yamada@example.com" }]),
    );
  });

  it("findDisabledUserIds：account_enabled=0の条件でSELECTし、user_idの配列に変換する", async () => {
    const { pool, getQueryText } = makeMockPool({
      recordset: [{ user_id: "u1" }, { user_id: "u3" }],
    });
    const repo = new AzureSqlUserRepository(async () => pool as never);

    const result = await repo.findDisabledUserIds();

    expect(getQueryText()).toContain("account_enabled = 0");
    expect(result).toEqual(["u1", "u3"]);
  });

  it("findDisabledUserIds：該当なしの場合、空配列を返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlUserRepository(async () => pool as never);

    const result = await repo.findDisabledUserIds();

    expect(result).toEqual([]);
  });

  it("findGuestUserIds：is_guest=1の条件でSELECTし、user_idの配列に変換する", async () => {
    const { pool, getQueryText } = makeMockPool({
      recordset: [{ user_id: "guest-001" }, { user_id: "guest-002" }],
    });
    const repo = new AzureSqlUserRepository(async () => pool as never);

    const result = await repo.findGuestUserIds();

    expect(getQueryText()).toContain("is_guest = 1");
    expect(result).toEqual(["guest-001", "guest-002"]);
  });

  it("findGuestUserIds：該当なしの場合、空配列を返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlUserRepository(async () => pool as never);

    const result = await repo.findGuestUserIds();

    expect(result).toEqual([]);
  });

  it("findMailByUserId：M_USERの主キー(connection_id, user_id)でmailを取得する", async () => {
    const { pool, inputCalls, getQueryText } = makeMockPool({
      recordset: [{ mail: "user-b@example.com" }],
    });
    const repo = new AzureSqlUserRepository(async () => pool as never);

    const result = await repo.findMailByUserId("user-b", "conn-bbbbbbbb");

    expect(getQueryText()).toContain(
      "SELECT mail FROM M_USER WHERE connection_id = @connectionId AND user_id = @userId",
    );
    expect(inputCalls).toEqual(
      expect.arrayContaining([
        { name: "connectionId", value: "conn-bbbbbbbb" },
        { name: "userId", value: "user-b" },
      ]),
    );
    expect(result).toBe("user-b@example.com");
  });

  it("findMailByUserId：該当行がない場合はnullを返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlUserRepository(async () => pool as never);

    expect(await repo.findMailByUserId("user-b", CONN)).toBeNull();
  });
});
