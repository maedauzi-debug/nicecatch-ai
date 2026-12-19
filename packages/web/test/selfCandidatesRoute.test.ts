/**
 * GET /api/self/candidates のRoute Handler自動テスト。
 * Web Track B-5でConnection境界・Kysely実装への切り替えに合わせて書き直した。
 *
 * 【検証手法】route.ts本体は変更せずに実行する。差し替えるのは次の3点のみ：
 *   - Better Auth（auth.api.getSession・listUserAccounts）：ログイン中のユーザーとMicrosoftアカウント
 *   - next/headers（headers()）：リクエストヘッダー（なりすまし用の独自ヘッダーを含められる）
 *   - lib/db（getWebDb）：本物のKysely（MssqlQueryCompiler）が生成したSQLを、模擬テーブル
 *     （M_CONNECTION・ORGANIZATION_MEMBERSHIP・T_CANDIDATE・T_CANDIDATE_COUNTERPART）で
 *     解釈して実行するKyselyインスタンス
 * Connectionコンテキストの解決（lib/connectionContext.ts）とRepository
 * （lib/kyselyCandidateRepository.ts）は本物のコードがそのまま動く。実DBには接続しない。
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
import type { WebDatabase } from "@/lib/db";

const TENANT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TENANT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONN_A = "conn-aaaaaaaa";
const CONN_B = "conn-bbbbbbbb";
const issuerOf = (tid: string) => `https://login.microsoftonline.com/${tid}/v2.0`;
type Row = Record<string, unknown>;

// ---- 模擬テーブル ------------------------------------------------------------------------
let tables: Record<string, Row[]>;
const executed: { sql: string; parameters: readonly unknown[] }[] = [];

function candidate(id: number, connectionId: string, actorUserId: string, extra: Row = {}): Row {
  return {
    candidate_id: String(id),
    connection_id: connectionId,
    team_id: "team-1",
    channel_id: "chan-1",
    message_id: `msg-${id}`,
    signal_type: "reaction",
    actor_user_id: actorUserId,
    message_date: new Date("2026-08-01T09:00:00Z"),
    detected_at: new Date("2026-08-02T00:00:00Z"),
    action_detail: "テスト用の行動内容",
    summary: "テスト用の要約",
    evidence_text: "対応しました",
    categories: JSON.stringify(["問題解決"]),
    confidence: "high",
    knowledge_candidate: false,
    suggested_questions: JSON.stringify([]),
    status: "pending_self_review",
    self_review_deadline: new Date("2026-08-05T00:00:00Z"),
    self_use_flag: false,
    hide_reason_type: null,
    hide_reason_note: null,
    hidden_by: null,
    deleted_at: null,
    ...extra,
  };
}

function whereMatcher(whereSql: string, params: readonly unknown[]) {
  const eqs = [...whereSql.matchAll(/"(\w+)" = @(\d+)/g)].map(
    (m) => [m[1]!, params[Number(m[2]) - 1]] as const,
  );
  const ins = [...whereSql.matchAll(/"(\w+)" in \(([^)]*)\)/g)].map(
    (m) => [m[1]!, [...m[2]!.matchAll(/@(\d+)/g)].map((p) => params[Number(p[1]) - 1])] as const,
  );
  return (row: Row) =>
    eqs.every(([c, v]) => String(row[c]) === String(v)) &&
    ins.every(([c, vs]) => vs.some((v) => String(row[c]) === String(v)));
}

class SimulatedConnection implements DatabaseConnection {
  async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    const { sql, parameters } = compiled;
    executed.push({ sql, parameters });
    if (!sql.startsWith("select")) throw new Error(`unexpected non-SELECT: ${sql}`);
    const table = /from "(\w+)"/.exec(sql)![1]!;
    const rows = (tables[table] ?? []).filter(
      whereMatcher(sql.split(" where ")[1] ?? "", parameters),
    );
    const cols = /^select (.*?) from/.exec(sql)![1]!;
    const projected =
      cols === "*"
        ? rows.map((r) => ({ ...r }))
        : rows.map((r) =>
            Object.fromEntries([...cols.matchAll(/"(\w+)"/g)].map((m) => [m[1]!, r[m[1]!]])),
          );
    return { rows: projected as R[] };
  }
  async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error("not supported");
  }
}
class SimulatedDriver implements Driver {
  async init() {}
  async acquireConnection() {
    return new SimulatedConnection();
  }
  async beginTransaction() {}
  async commitTransaction() {}
  async rollbackTransaction() {}
  async releaseConnection() {}
  async destroy() {}
}
const simulatedDb = new Kysely<WebDatabase>({
  dialect: {
    createAdapter: () => new MssqlAdapter(),
    createDriver: () => new SimulatedDriver(),
    createIntrospector: (k) => new MssqlIntrospector(k),
    createQueryCompiler: () => new MssqlQueryCompiler(),
  },
});

// ---- Better Auth・next/headers・DBのモック -----------------------------------------------
let mockSession: { user: { id: string; entraObjectId?: string; email?: string } } | null = null;
let mockAccounts: { providerId: string; issuer: string; accountId: string }[] = [];
let mockRequestHeaders = new Headers();
let mockDb: Kysely<WebDatabase> | undefined = simulatedDb;

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => mockRequestHeaders),
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => (mockSession ? { session: {}, ...mockSession } : null)),
      listUserAccounts: vi.fn(async () =>
        mockAccounts.map((a, i) => ({
          ...a,
          id: `acc-${i}`,
          userId: mockSession?.user.id,
          scopes: [],
        })),
      ),
    },
  },
}));
vi.mock("@/lib/db", () => ({ getWebDb: () => mockDb }));

function loginAs(userId: string, tenantId: string, oid: string) {
  mockSession = { user: { id: userId, entraObjectId: oid, email: "same@example.com" } };
  mockAccounts = [{ providerId: "microsoft", issuer: issuerOf(tenantId), accountId: oid }];
}

beforeEach(() => {
  executed.length = 0;
  mockSession = null;
  mockAccounts = [];
  mockRequestHeaders = new Headers();
  mockDb = simulatedDb;
  tables = {
    M_CONNECTION: [
      {
        connection_id: CONN_A,
        organization_id: "org-default",
        external_tenant_id: TENANT_A,
        status: "active",
      },
      {
        connection_id: CONN_B,
        organization_id: "org-default",
        external_tenant_id: TENANT_B,
        status: "active",
      },
    ],
    ORGANIZATION_MEMBERSHIP: [
      // Aユーザー
      {
        connection_id: CONN_A,
        nicecatch_user_id: "user-a",
        organization_id: "org-default",
        role: "member",
        m_user_id: "oid-a",
      },
      // Bユーザー
      {
        connection_id: CONN_B,
        nicecatch_user_id: "user-b",
        organization_id: "org-default",
        role: "member",
        m_user_id: "oid-b",
      },
      // m_user_id未リンクのユーザー
      {
        connection_id: CONN_A,
        nicecatch_user_id: "user-unlinked",
        organization_id: "org-default",
        role: "member",
        m_user_id: null,
      },
    ],
    T_CANDIDATE: [
      candidate(1, CONN_A, "oid-a"),
      candidate(2, CONN_A, "oid-other"),
      candidate(9, CONN_B, "oid-b"),
      // 同じoidの候補が別Connectionにある場合（誤登録を想定）
      candidate(10, CONN_B, "oid-a"),
    ],
    T_CANDIDATE_COUNTERPART: [],
  };
});

async function callGet() {
  const { GET } = await import("../app/api/self/candidates/route");
  const response = await GET();
  return { response, body: await response.json() };
}

describe("GET /api/self/candidates（B-5：Connection境界・Kysely）", () => {
  it("TC-03：未認証の場合は401を返し、候補データを含まない", async () => {
    const { response, body } = await callGet();
    expect(response.status).toBe(401);
    expect(body.candidates).toBeUndefined();
    expect(executed).toHaveLength(0);
  });

  it("TC-01：Membershipのあるユーザーは、自分のConnection内の自分の候補だけを取得できる", async () => {
    loginAs("user-a", TENANT_A, "oid-a");
    const { response, body } = await callGet();

    expect(response.status).toBe(200);
    expect(body.candidates.map((c: { id: number }) => c.id)).toEqual([1]);
    expect(body.candidates[0].actorAadObjectId).toBe("oid-a");
    // 候補の検索は、解決したconnection_idとm_user_idで行われる
    const candidateQuery = executed.find((e) => e.sql.includes('from "T_CANDIDATE" where'))!;
    expect(candidateQuery.sql).toContain('"connection_id" = @1');
    expect(candidateQuery.sql).toContain('"actor_user_id" = @2');
    expect(candidateQuery.parameters).toEqual([CONN_A, "oid-a"]);
  });

  it("TC-04：他ユーザーの候補・同じoidでも別Connectionの候補は返らない（データ分離）", async () => {
    loginAs("user-a", TENANT_A, "oid-a");
    const { body } = await callGet();
    const ids = body.candidates.map((c: { id: number }) => c.id);
    expect(ids).not.toContain(2); // 同じConnectionの他ユーザー
    expect(ids).not.toContain(10); // 同じoidだが別Connection
    expect(ids).not.toContain(9); // 別Connectionの他ユーザー
  });

  it("Bユーザーは、BのConnectionの自分の候補だけを取得できる", async () => {
    loginAs("user-b", TENANT_B, "oid-b");
    const { response, body } = await callGet();
    expect(response.status).toBe(200);
    expect(body.candidates.map((c: { id: number }) => c.id)).toEqual([9]);
  });

  it("TC-02：候補が0件でも、500エラーにならず正常な空配列を返す", async () => {
    tables.T_CANDIDATE = [];
    loginAs("user-a", TENANT_A, "oid-a");
    const { response, body } = await callGet();
    expect(response.status).toBe(200);
    expect(body.candidates).toEqual([]);
  });

  it("Membershipなし：403 MEMBERSHIP_NOT_FOUND（候補は検索しない）", async () => {
    loginAs("user-without-membership", TENANT_A, "oid-x");
    const { response, body } = await callGet();
    expect(response.status).toBe(403);
    expect(body).toEqual({ error: "Forbidden", reason: "MEMBERSHIP_NOT_FOUND" });
    expect(executed.some((e) => e.sql.includes('from "T_CANDIDATE"'))).toBe(false);
  });

  it("別Connectionのユーザー：Aテナントでログインしたユーザーは、BのMembershipを使えず403", async () => {
    // user-bのMembershipはBにしかないが、Aテナントのアカウントでログインしている
    loginAs("user-b", TENANT_A, "oid-b");
    const { response, body } = await callGet();
    expect(response.status).toBe(403);
    expect(body.reason).toBe("MEMBERSHIP_NOT_FOUND");
    expect(executed.some((e) => e.sql.includes('from "T_CANDIDATE"'))).toBe(false);
  });

  it("M_USER未リンク：403 M_USER_NOT_LINKED", async () => {
    loginAs("user-unlinked", TENANT_A, "oid-u");
    const { response, body } = await callGet();
    expect(response.status).toBe(403);
    expect(body).toEqual({ error: "Forbidden", reason: "M_USER_NOT_LINKED" });
  });

  it("未登録Tenant：403 CONNECTION_NOT_REGISTERED", async () => {
    loginAs("user-z", "dddddddd-dddd-4ddd-8ddd-dddddddddddd", "oid-z");
    const { response, body } = await callGet();
    expect(response.status).toBe(403);
    expect(body).toEqual({ error: "Forbidden", reason: "CONNECTION_NOT_REGISTERED" });
  });

  it("業務DB未設定：503（認可を判断できないため拒否）", async () => {
    mockDb = undefined;
    loginAs("user-a", TENANT_A, "oid-a");
    const { response } = await callGet();
    expect(response.status).toBe(503);
  });

  it("重要：クライアント由来の値は一切参照されない（GETはrequestを受け取らず、独自ヘッダーも使わない）", async () => {
    const { GET } = await import("../app/api/self/candidates/route");
    expect(GET.length).toBe(0);

    loginAs("user-a", TENANT_A, "oid-a");
    mockRequestHeaders = new Headers({
      "x-connection-id": CONN_B,
      "x-tenant-id": TENANT_B,
      "x-user-id": "user-b",
      "x-m-user-id": "oid-b",
    });
    const { response, body } = await callGet();
    expect(response.status).toBe(200);
    expect(body.candidates.map((c: { id: number }) => c.id)).toEqual([1]);
    const allParams = executed.flatMap((e) => e.parameters);
    expect(allParams).not.toContain(CONN_B);
    expect(allParams).not.toContain("user-b");
    expect(allParams).not.toContain("oid-b");
  });
});
