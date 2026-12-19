/**
 * lib/connectionContext.ts（Web Track B-1 + B-2）のテスト。
 *
 * - resolveConnectionContext：Tenant解決・Membership認可の判定ロジック
 * - getConnectionContext：セッション（モック）→ Better Authのアカウント（モック）→
 *   実際のKyselyクエリ生成（記録用ドライバー）までを通しで確認する。
 *   記録用ドライバーは、発行されたSQLとパラメータを記録し、模擬テーブルの行を返す。
 *   実DBには接続しない（テストデータの投入なし）。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  Kysely,
  MssqlAdapter,
  MssqlIntrospector,
  MssqlQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
} from "kysely";
import type { WebDatabase } from "../lib/db";
import type { ConnectionDirectory, LinkedAccount } from "../lib/connectionContext";

// ---- テスト用データ（実DBの形に合わせた模擬テーブル） ----------------------------------
const TENANT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TENANT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TENANT_UNKNOWN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const issuerOf = (tid: string) => `https://login.microsoftonline.com/${tid}/v2.0`;

interface ConnRow {
  connection_id: string;
  organization_id: string;
  external_tenant_id: string;
  status: string;
}
interface MemberRow {
  connection_id: string;
  nicecatch_user_id: string;
  organization_id: string;
  role: string;
  m_user_id: string | null;
}

const CONNECTIONS: ConnRow[] = [
  {
    connection_id: "conn-a",
    organization_id: "org-default",
    external_tenant_id: TENANT_A,
    status: "active",
  },
  {
    connection_id: "conn-b",
    organization_id: "org-default",
    external_tenant_id: TENANT_B,
    status: "active",
  },
  {
    connection_id: "conn-c",
    organization_id: "org-other",
    external_tenant_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    status: "active",
  },
];

function directoryFrom(connections: ConnRow[], memberships: MemberRow[]): ConnectionDirectory {
  return {
    async findActiveConnectionsByTenantId(tenantId) {
      return connections
        .filter((c) => c.external_tenant_id === tenantId && c.status === "active")
        .map((c) => ({ connectionId: c.connection_id, organizationId: c.organization_id }));
    },
    async findMembership(connectionId, nicecatchUserId) {
      const m = memberships.find(
        (r) => r.connection_id === connectionId && r.nicecatch_user_id === nicecatchUserId,
      );
      return m
        ? { organizationId: m.organization_id, role: m.role, mUserId: m.m_user_id }
        : undefined;
    },
  };
}

const accountA: LinkedAccount = {
  providerId: "microsoft",
  issuer: issuerOf(TENANT_A),
  accountId: "oid-a",
};
const accountB: LinkedAccount = {
  providerId: "microsoft",
  issuer: issuerOf(TENANT_B),
  accountId: "oid-b",
};

// ---- 記録用Kyselyドライバー（SQL生成は本物のMssqlQueryCompilerを使う） -------------------
const executed: { sql: string; parameters: readonly unknown[] }[] = [];
let tables: { M_CONNECTION: ConnRow[]; ORGANIZATION_MEMBERSHIP: MemberRow[] } = {
  M_CONNECTION: [],
  ORGANIZATION_MEMBERSHIP: [],
};

class RecordingConnection implements DatabaseConnection {
  async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    executed.push({ sql: compiled.sql, parameters: compiled.parameters });
    const p = compiled.parameters as string[];
    if (compiled.sql.includes('from "M_CONNECTION"')) {
      // where external_tenant_id = @1 and status = @2
      const rows = tables.M_CONNECTION.filter(
        (r) => r.external_tenant_id === p[0] && r.status === p[1],
      );
      return {
        rows: rows.map((r) => ({
          connection_id: r.connection_id,
          organization_id: r.organization_id,
        })) as R[],
      };
    }
    if (compiled.sql.includes('from "ORGANIZATION_MEMBERSHIP"')) {
      // where connection_id = @1 and nicecatch_user_id = @2
      const rows = tables.ORGANIZATION_MEMBERSHIP.filter(
        (r) => r.connection_id === p[0] && r.nicecatch_user_id === p[1],
      );
      return {
        rows: rows.map((r) => ({
          organization_id: r.organization_id,
          role: r.role,
          m_user_id: r.m_user_id,
        })) as R[],
      };
    }
    throw new Error(`unexpected SQL: ${compiled.sql}`);
  }
  async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error("not supported");
  }
}
class RecordingDriver implements Driver {
  async init() {}
  async acquireConnection() {
    return new RecordingConnection();
  }
  async beginTransaction() {}
  async commitTransaction() {}
  async rollbackTransaction() {}
  async releaseConnection() {}
  async destroy() {}
}
const recordingDb = new Kysely<WebDatabase>({
  dialect: {
    createAdapter: () => new MssqlAdapter(),
    createDriver: () => new RecordingDriver(),
    createIntrospector: (db) => new MssqlIntrospector(db),
    createQueryCompiler: () => new MssqlQueryCompiler(),
  },
});

// ---- Better Auth・DB接続のモック ------------------------------------------------------------
const mockGetSession = vi.fn();
const mockListUserAccounts = vi.fn();
let mockDb: Kysely<WebDatabase> | undefined = recordingDb;
vi.mock("../lib/auth", () => ({
  auth: {
    api: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
      listUserAccounts: (...args: unknown[]) => mockListUserAccounts(...args),
    },
  },
}));
vi.mock("../lib/db", () => ({ getWebDb: () => mockDb }));

const {
  parseEntraTenantIdFromIssuer,
  resolveConnectionContext,
  getConnectionContext,
  connectionContextErrorResponse,
  createKyselyConnectionDirectory,
} = await import("../lib/connectionContext");

function sessionOf(userId: string, email: string) {
  return {
    user: { id: userId, email, entraObjectId: "ignored-by-resolver" },
    session: { id: "s" },
  };
}

beforeEach(() => {
  executed.length = 0;
  mockGetSession.mockReset();
  mockListUserAccounts.mockReset();
  mockDb = recordingDb;
  tables = { M_CONNECTION: [...CONNECTIONS], ORGANIZATION_MEMBERSHIP: [] };
});

describe("parseEntraTenantIdFromIssuer", () => {
  it("Entra ID v2.0のissuerからTenant IDを取り出す（小文字化）", () => {
    expect(parseEntraTenantIdFromIssuer(issuerOf(TENANT_A.toUpperCase()))).toBe(TENANT_A);
  });

  it("形式が一致しないissuerはundefined（v1のsts.windows.net・別ホスト・末尾違い・GUIDでない）", () => {
    expect(parseEntraTenantIdFromIssuer(`https://sts.windows.net/${TENANT_A}/`)).toBeUndefined();
    expect(
      parseEntraTenantIdFromIssuer(`https://evil.example.com/${TENANT_A}/v2.0`),
    ).toBeUndefined();
    expect(parseEntraTenantIdFromIssuer(`${issuerOf(TENANT_A)}/extra`)).toBeUndefined();
    expect(
      parseEntraTenantIdFromIssuer("https://login.microsoftonline.com/common/v2.0"),
    ).toBeUndefined();
  });
});

describe("resolveConnectionContext（B-1 + B-2の判定）", () => {
  const memberA: MemberRow = {
    connection_id: "conn-a",
    nicecatch_user_id: "user-a",
    organization_id: "org-default",
    role: "member",
    m_user_id: "oid-a",
  };

  it("1. 登録済みTenant＋正しいMembership：Connectionコンテキストが確定する", async () => {
    const result = await resolveConnectionContext({
      nicecatchUserId: "user-a",
      accounts: [accountA],
      directory: directoryFrom(CONNECTIONS, [memberA]),
    });
    expect(result).toEqual({
      ok: true,
      context: {
        connectionId: "conn-a",
        organizationId: "org-default",
        nicecatchUserId: "user-a",
        mUserId: "oid-a",
        // issuerから取り出し、M_CONNECTION.external_tenant_idとの
        // 一致を確認済みのTenant IDがコンテキストに載る（Teamsディープリンクに使う）。
        // クライアントから渡された値ではないことが、この経路で担保される。
        externalTenantId: TENANT_A,
        membershipRole: "member",
      },
    });
  });

  it("2. 未登録Tenant：CONNECTION_NOT_REGISTERED（403）", async () => {
    const result = await resolveConnectionContext({
      nicecatchUserId: "user-z",
      accounts: [{ providerId: "microsoft", issuer: issuerOf(TENANT_UNKNOWN), accountId: "oid-z" }],
      directory: directoryFrom(CONNECTIONS, []),
    });
    expect(result).toEqual({ ok: false, status: 403, reason: "CONNECTION_NOT_REGISTERED" });
  });

  it("3. Membershipなし：MEMBERSHIP_NOT_FOUND（403）", async () => {
    const result = await resolveConnectionContext({
      nicecatchUserId: "user-a",
      accounts: [accountA],
      directory: directoryFrom(CONNECTIONS, []),
    });
    expect(result).toEqual({ ok: false, status: 403, reason: "MEMBERSHIP_NOT_FOUND" });
  });

  it("4. 停止中（status≠active）のConnectionは解決しない（MEMBERSHIP_INACTIVEは現行スキーマで判定不可のため返さない）", async () => {
    const suspended = CONNECTIONS.map((c) =>
      c.connection_id === "conn-a" ? { ...c, status: "suspended" } : c,
    );
    const result = await resolveConnectionContext({
      nicecatchUserId: "user-a",
      accounts: [accountA],
      directory: directoryFrom(suspended, [memberA]),
    });
    expect(result).toEqual({ ok: false, status: 403, reason: "CONNECTION_NOT_REGISTERED" });
  });

  it("5. MembershipはあるがM_USER未リンク（m_user_id NULL）：M_USER_NOT_LINKED（403）", async () => {
    const result = await resolveConnectionContext({
      nicecatchUserId: "user-a",
      accounts: [accountA],
      directory: directoryFrom(CONNECTIONS, [{ ...memberA, m_user_id: null }]),
    });
    expect(result).toEqual({ ok: false, status: 403, reason: "M_USER_NOT_LINKED" });
  });

  it("5b. m_user_idがログイン中のEntra Object IDと異なる：M_USER_NOT_LINKED（403）", async () => {
    const result = await resolveConnectionContext({
      nicecatchUserId: "user-a",
      accounts: [accountA],
      directory: directoryFrom(CONNECTIONS, [{ ...memberA, m_user_id: "oid-someone-else" }]),
    });
    expect(result).toEqual({ ok: false, status: 403, reason: "M_USER_NOT_LINKED" });
  });

  it("6. Connection AのユーザーはConnection BのMembershipを利用できない", async () => {
    // user-aのMembershipがBにしか存在しない（誤登録を想定）
    const result = await resolveConnectionContext({
      nicecatchUserId: "user-a",
      accounts: [accountA],
      directory: directoryFrom(CONNECTIONS, [
        { ...memberA, connection_id: "conn-b", m_user_id: "oid-a" },
      ]),
    });
    expect(result).toEqual({ ok: false, status: 403, reason: "MEMBERSHIP_NOT_FOUND" });
  });

  it("8. 複数Connection環境：ログインTenantのConnectionだけが解決される／1つに定まらなければ拒否", async () => {
    const both = [
      memberA,
      { ...memberA, connection_id: "conn-b", nicecatch_user_id: "user-b", m_user_id: "oid-b" },
    ];
    const a = await resolveConnectionContext({
      nicecatchUserId: "user-a",
      accounts: [accountA],
      directory: directoryFrom(CONNECTIONS, both),
    });
    const b = await resolveConnectionContext({
      nicecatchUserId: "user-b",
      accounts: [accountB],
      directory: directoryFrom(CONNECTIONS, both),
    });
    expect(a.ok && a.context.connectionId).toBe("conn-a");
    expect(b.ok && b.context.connectionId).toBe("conn-b");

    const duplicated = [...CONNECTIONS, { ...CONNECTIONS[0]!, connection_id: "conn-aa" }];
    const ambiguous = await resolveConnectionContext({
      nicecatchUserId: "user-a",
      accounts: [accountA],
      directory: directoryFrom(duplicated, both),
    });
    expect(ambiguous).toEqual({ ok: false, status: 403, reason: "CONNECTION_NOT_REGISTERED" });
  });

  it("Microsoftアカウントが0件・複数件：どのTenantか一意に決められないため拒否", async () => {
    const dir = directoryFrom(CONNECTIONS, [memberA]);
    expect(
      await resolveConnectionContext({ nicecatchUserId: "user-a", accounts: [], directory: dir }),
    ).toEqual({
      ok: false,
      status: 403,
      reason: "CONNECTION_NOT_REGISTERED",
    });
    expect(
      await resolveConnectionContext({
        nicecatchUserId: "user-a",
        accounts: [accountA, accountB],
        directory: dir,
      }),
    ).toEqual({ ok: false, status: 403, reason: "CONNECTION_NOT_REGISTERED" });
  });
});

describe("getConnectionContext（セッション → Better Authアカウント → Kyselyクエリ）", () => {
  it("未ログイン：401", async () => {
    mockGetSession.mockResolvedValue(null);
    const result = await getConnectionContext(new Headers());
    expect(result).toEqual({ ok: false, status: 401 });
    expect(mockListUserAccounts).not.toHaveBeenCalled();
    expect(executed).toHaveLength(0);
  });

  it("業務DBの接続先が未設定：503（認可を判断できないため拒否）", async () => {
    mockDb = undefined;
    mockGetSession.mockResolvedValue(sessionOf("user-a", "a@example.com"));
    const result = await getConnectionContext(new Headers());
    expect(result).toEqual({ ok: false, status: 503 });
  });

  it("1. 正常：サーバー側で解決したconnection_idでMembershipを検索する（SQL・パラメータを確認）", async () => {
    tables.ORGANIZATION_MEMBERSHIP = [
      {
        connection_id: "conn-a",
        nicecatch_user_id: "user-a",
        organization_id: "org-default",
        role: "member",
        m_user_id: "oid-a",
      },
    ];
    mockGetSession.mockResolvedValue(sessionOf("user-a", "a@example.com"));
    mockListUserAccounts.mockResolvedValue([
      { ...accountA, id: "acc-1", userId: "user-a", scopes: [] },
    ]);

    const result = await getConnectionContext(
      new Headers({ cookie: "better-auth.session_token=x" }),
    );

    expect(result.ok && result.context.connectionId).toBe("conn-a");
    expect(executed).toHaveLength(2);
    expect(executed[0]!.sql).toContain('from "M_CONNECTION"');
    expect(executed[0]!.sql).toContain('"external_tenant_id" = @1');
    expect(executed[0]!.sql).toContain('"status" = @2');
    expect(executed[0]!.parameters).toEqual([TENANT_A, "active"]);
    expect(executed[1]!.sql).toContain('from "ORGANIZATION_MEMBERSHIP"');
    expect(executed[1]!.sql).toContain('"connection_id" = @1');
    expect(executed[1]!.sql).toContain('"nicecatch_user_id" = @2');
    expect(executed[1]!.parameters).toEqual(["conn-a", "user-a"]);
  });

  it("7. クライアントがconnection_id・tenant・user IDを送っても、解決結果・検索条件は変わらない", async () => {
    tables.ORGANIZATION_MEMBERSHIP = [
      {
        connection_id: "conn-b",
        nicecatch_user_id: "user-b",
        organization_id: "org-default",
        role: "admin",
        m_user_id: "oid-b",
      },
    ];
    mockGetSession.mockResolvedValue(sessionOf("user-a", "a@example.com"));
    mockListUserAccounts.mockResolvedValue([
      { ...accountA, id: "acc-1", userId: "user-a", scopes: [] },
    ]);

    const spoofed = new Headers({
      cookie: "better-auth.session_token=x",
      "x-connection-id": "conn-b",
      "x-tenant-id": TENANT_B,
      "x-user-id": "user-b",
    });
    const result = await getConnectionContext(spoofed);

    expect(result).toEqual({ ok: false, status: 403, reason: "MEMBERSHIP_NOT_FOUND" });
    expect(executed.map((e) => e.parameters)).toEqual([
      [TENANT_A, "active"],
      ["conn-a", "user-a"],
    ]);
    expect(executed.flatMap((e) => e.parameters)).not.toContain("conn-b");
    expect(executed.flatMap((e) => e.parameters)).not.toContain("user-b");
  });

  it("9. 同じemailのA/Bユーザーは別ユーザーとして、それぞれ自分のConnectionだけに解決される（emailを使わない）", async () => {
    tables.ORGANIZATION_MEMBERSHIP = [
      {
        connection_id: "conn-a",
        nicecatch_user_id: "user-a",
        organization_id: "org-default",
        role: "member",
        m_user_id: "oid-a",
      },
      {
        connection_id: "conn-b",
        nicecatch_user_id: "user-b",
        organization_id: "org-default",
        role: "member",
        m_user_id: "oid-b",
      },
    ];
    const sameEmail = "same.person@example.com";

    mockGetSession.mockResolvedValue(sessionOf("user-b", sameEmail));
    mockListUserAccounts.mockResolvedValue([
      { ...accountB, id: "acc-2", userId: "user-b", scopes: [] },
    ]);
    const resultB = await getConnectionContext(new Headers());

    mockGetSession.mockResolvedValue(sessionOf("user-a", sameEmail));
    mockListUserAccounts.mockResolvedValue([
      { ...accountA, id: "acc-1", userId: "user-a", scopes: [] },
    ]);
    const resultA = await getConnectionContext(new Headers());

    expect(resultB.ok && resultB.context).toMatchObject({
      connectionId: "conn-b",
      nicecatchUserId: "user-b",
      mUserId: "oid-b",
    });
    expect(resultA.ok && resultA.context).toMatchObject({
      connectionId: "conn-a",
      nicecatchUserId: "user-a",
      mUserId: "oid-a",
    });
    expect(executed.flatMap((e) => e.parameters)).not.toContain(sameEmail);
  });
});

describe("createKyselyConnectionDirectory・connectionContextErrorResponse", () => {
  it("M_CONNECTIONはstatus='active'のみ、ORGANIZATION_MEMBERSHIPは(connection_id, nicecatch_user_id)で検索する", async () => {
    tables.ORGANIZATION_MEMBERSHIP = [
      {
        connection_id: "conn-a",
        nicecatch_user_id: "user-a",
        organization_id: "org-default",
        role: "member",
        m_user_id: "oid-a",
      },
    ];
    const dir = createKyselyConnectionDirectory(recordingDb);
    expect(await dir.findActiveConnectionsByTenantId(TENANT_B)).toEqual([
      { connectionId: "conn-b", organizationId: "org-default" },
    ]);
    expect(await dir.findMembership("conn-b", "user-a")).toBeUndefined();
    expect(await dir.findMembership("conn-a", "user-a")).toEqual({
      organizationId: "org-default",
      role: "member",
      mUserId: "oid-a",
    });
  });

  it("403レスポンスは理由コードだけを返し、Tenant・Connection・Organizationの情報を含めない", async () => {
    const res = connectionContextErrorResponse({
      ok: false,
      status: 403,
      reason: "CONNECTION_NOT_REGISTERED",
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden", reason: "CONNECTION_NOT_REGISTERED" });
    const unauth = connectionContextErrorResponse({ ok: false, status: 401 });
    expect(unauth.status).toBe(401);
    expect(await unauth.json()).toEqual({ error: "Unauthorized" });
  });
});
