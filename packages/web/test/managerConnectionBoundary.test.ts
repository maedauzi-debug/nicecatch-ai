/**
 * manager向けAPI 5本のConnection境界テスト。
 *
 * 【検証手法】selfCandidatesRoute.test.tsと同じ。route.ts・_shared.ts・
 * lib/connectionContext.ts・lib/managerRepositories.ts（Kysely実装）は本物のコードがそのまま動く。
 * 差し替えるのは次の3点のみ：
 *   - Better Auth（auth.api.getSession・listUserAccounts）：ログイン中のユーザーとMicrosoftアカウント
 *   - next/headers（headers()）：リクエストヘッダー（なりすまし用の独自ヘッダーを含められる）
 *   - lib/db（getWebDb）：本物のKysely（MssqlQueryCompiler）が生成したSQLを、模擬テーブルで
 *     解釈して実行するKyselyインスタンス（SELECT・UPDATEのみ対応）
 * 予定の保存先（インメモリ実装）はB-7の対象のため、schedule/_shared.tsのものをそのまま使う。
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
import { KyselyOrgRelationRepository } from "@/lib/kyselyOrgRelationRepository";

const TENANT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TENANT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TENANT_UNREGISTERED = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CONN_A = "conn-aaaaaaaa";
const CONN_B = "conn-bbbbbbbb";
const issuerOf = (tid: string) => `https://login.microsoftonline.com/${tid}/v2.0`;
type Row = Record<string, unknown>;

// ---- 模擬テーブル ------------------------------------------------------------------------
let tables: Record<string, Row[]>;
const executed: { sql: string; parameters: readonly unknown[] }[] = [];

function candidate(id: number, connectionId: string, actorUserId: string): Row {
  return {
    candidate_id: String(id),
    connection_id: connectionId,
    team_id: "team-1",
    channel_id: "chan-1",
    message_id: `msg-${id}`,
    signal_type: "reaction",
    actor_user_id: actorUserId,
    message_date: new Date(`2026-08-0${(id % 9) + 1}T09:00:00Z`),
    detected_at: new Date("2026-08-10T00:00:00Z"),
    action_detail: "テスト用の行動内容",
    summary: "テスト用の要約",
    evidence_text: "対応しました",
    categories: JSON.stringify(["問題解決"]),
    confidence: "high",
    knowledge_candidate: false,
    suggested_questions: JSON.stringify([]),
    status: "visible_to_manager",
    self_review_deadline: new Date("2026-08-05T00:00:00Z"),
    self_use_flag: false,
    hide_reason_type: null,
    hide_reason_note: null,
    hidden_by: null,
    deleted_at: null,
  };
}

function relation(connectionId: string, manager: string, member: string, validTo?: string): Row {
  return {
    connection_id: connectionId,
    manager_user_id: manager,
    member_user_id: member,
    valid_from: new Date("2026-01-01T00:00:00Z"),
    valid_to: validTo ? new Date(`${validTo}T00:00:00Z`) : null,
  };
}

const param = (params: readonly unknown[], n: string) => params[Number(n) - 1];

/** WHERE句（Kyselyが生成する形）を解釈する：= / in / valid_fromの<= / (valid_to is null or >=) */
function whereMatcher(whereSql: string, params: readonly unknown[]) {
  const eqs = [...whereSql.matchAll(/"(\w+)" = @(\d+)/g)].map(
    (m) => [m[1]!, param(params, m[2]!)] as const,
  );
  const ins = [...whereSql.matchAll(/"(\w+)" in \(([^)]*)\)/g)].map(
    (m) => [m[1]!, [...m[2]!.matchAll(/@(\d+)/g)].map((p) => param(params, p[1]!))] as const,
  );
  const lte = [...whereSql.matchAll(/"(\w+)" <= @(\d+)/g)].map(
    (m) => [m[1]!, param(params, m[2]!) as Date] as const,
  );
  const nullOrGte = [...whereSql.matchAll(/\("(\w+)" is null or "\1" >= @(\d+)\)/g)].map(
    (m) => [m[1]!, param(params, m[2]!) as Date] as const,
  );
  const known = whereSql
    .replace(/\("(\w+)" is null or "\1" >= @(\d+)\)/g, "")
    .replace(/"(\w+)" (=|<=) @(\d+)/g, "")
    .replace(/"(\w+)" in \(([^)]*)\)/g, "")
    .replace(/\band\b/g, "")
    .trim();
  if (known !== "") throw new Error(`unsupported WHERE: ${whereSql}`);
  return (row: Row) =>
    eqs.every(([c, v]) => String(row[c]) === String(v)) &&
    ins.every(([c, vs]) => vs.some((v) => String(row[c]) === String(v))) &&
    lte.every(([c, v]) => (row[c] as Date).getTime() <= v.getTime()) &&
    nullOrGte.every(([c, v]) => row[c] === null || (row[c] as Date).getTime() >= v.getTime());
}

class SimulatedConnection implements DatabaseConnection {
  async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    const { sql, parameters } = compiled;
    executed.push({ sql, parameters });

    const update = /^update "(\w+)" set (.*?) where (.*)$/.exec(sql);
    if (update) {
      const [, table, setSql, whereSql] = update;
      const assignments = [...setSql!.matchAll(/"(\w+)" = @(\d+)/g)].map(
        (m) => [m[1]!, param(parameters, m[2]!)] as const,
      );
      const matches = (tables[table!] ?? []).filter(whereMatcher(whereSql!, parameters));
      for (const row of matches) for (const [c, v] of assignments) row[c] = v;
      return { rows: [], numAffectedRows: BigInt(matches.length) };
    }

    // 1on1予定のINSERT（SQL永続化）に対応する。
    const insert = /^insert into "(\w+)" \((.*?)\) values \((.*?)\)$/.exec(sql);
    if (insert) {
      const [, table, colSql, valSql] = insert;
      const cols = [...colSql!.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
      const vals = [...valSql!.matchAll(/@(\d+)/g)].map((m) => param(parameters, m[1]!));
      if (cols.length !== vals.length) throw new Error(`unsupported INSERT: ${sql}`);
      const row: Row = Object.fromEntries(cols.map((c, i) => [c, vals[i]]));
      // IDENTITY列を模擬する（schedule_idは指定せずINSERTされる）
      row.schedule_id = String((tables[table!] ?? []).length + 1);
      (tables[table!] ??= []).push(row);
      return { rows: [], numAffectedRows: BigInt(1) };
    }

    if (!sql.startsWith("select")) throw new Error(`unexpected statement: ${sql}`);
    const table = /from "(\w+)"/.exec(sql)![1]!;
    // ORDER BYをWHERE条件と分けて解釈する（指定があればその列で並べる）。
    const [beforeOrder, orderSql] = sql.split(" order by ");
    const rows = (tables[table] ?? []).filter(
      whereMatcher(beforeOrder!.split(" where ")[1] ?? "", parameters),
    );
    if (orderSql) {
      const o = /"(\w+)"(?:\s+(asc|desc))?/.exec(orderSql);
      if (!o) throw new Error(`unsupported ORDER BY: ${orderSql}`);
      const col = o[1]!;
      const dir = o[2] === "desc" ? -1 : 1;
      rows.sort((a, b) => {
        const x = a[col] as string | number | Date;
        const y = b[col] as string | number | Date;
        return x < y ? -dir : x > y ? dir : 0;
      });
    }
    const cols = /^select (?:distinct )?(.*?) from/.exec(beforeOrder!)![1]!;
    let projected =
      cols === "*"
        ? rows.map((r) => ({ ...r }))
        : rows.map((r) =>
            Object.fromEntries([...cols.matchAll(/"(\w+)"/g)].map((m) => [m[1]!, r[m[1]!]])),
          );
    if (sql.startsWith("select distinct")) {
      const seen = new Set<string>();
      projected = projected.filter((r) => {
        const key = JSON.stringify(r);
        return seen.has(key) ? false : (seen.add(key), true);
      });
    }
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
let mockSession: { user: { id: string; entraObjectId?: string } } | null = null;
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
  // entraObjectIdには、Connectionコンテキストと異なる値を入れる（使われないことの確認）
  mockSession = { user: { id: userId, entraObjectId: "session-entra-object-id-not-used" } };
  mockAccounts = [{ providerId: "microsoft", issuer: issuerOf(tenantId), accountId: oid }];
}

function membership(connectionId: string, userId: string, mUserId: string | null, role = "member") {
  return {
    connection_id: connectionId,
    nicecatch_user_id: userId,
    organization_id: "org-default",
    role,
    m_user_id: mUserId,
  };
}

beforeEach(async () => {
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
      membership(CONN_A, "user-mgr-a", "oid-mgr-a"),
      membership(CONN_B, "user-mgr-b", "oid-mgr-b"),
      membership(CONN_A, "user-unlinked", null),
      // Aでadmin権限を持つが、M_ORG_RELATIONに配下のいないユーザー（role≠manager判定の確認用）
      membership(CONN_A, "user-admin-a", "oid-admin-a", "admin"),
      // Aのユーザーだが、配下関係がBのConnectionにしかないユーザー
      membership(CONN_A, "user-mgr-b-only", "oid-mgr-b-only"),
    ],
    M_ORG_RELATION: [
      relation(CONN_A, "oid-mgr-a", "oid-mem-a1"),
      relation(CONN_A, "oid-mgr-a", "oid-mem-a-old", "2026-02-01"), // 終了済み
      relation(CONN_B, "oid-mgr-b", "oid-mem-b1"),
      // 同じmanager oidの関係が別Connectionにある場合（誤登録を想定）
      relation(CONN_B, "oid-mgr-a", "oid-mem-b1"),
      relation(CONN_B, "oid-mgr-b-only", "oid-mem-b1"),
    ],
    T_CANDIDATE: [
      candidate(1, CONN_A, "oid-mem-a1"),
      candidate(2, CONN_A, "oid-mem-a-old"),
      candidate(9, CONN_B, "oid-mem-b1"),
      // 同じactor oidの候補が別Connectionにある場合（誤登録を想定）
      candidate(10, CONN_B, "oid-mem-a1"),
    ],
    T_CANDIDATE_COUNTERPART: [],
    T_ONE_ON_ONE_SCHEDULE: [], // 1on1予定の保存先（B-7）
  };
});

const statusOf = (id: number) =>
  tables.T_CANDIDATE!.find((r) => r.candidate_id === String(id))!.status;
const updates = () => executed.filter((e) => e.sql.startsWith("update"));
const businessQueries = () =>
  executed.filter((e) => /"(T_CANDIDATE|T_CANDIDATE_COUNTERPART|M_ORG_RELATION)"/.test(e.sql));

// ---- 各APIの呼び出し ----------------------------------------------------------------------
async function callList(query = "") {
  const { GET } = await import("../app/api/manager/candidates/route");
  const response = await GET(new Request(`http://localhost/api/manager/candidates${query}`));
  return { response, body: await response.json() };
}
async function callAdopt(id: number) {
  const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");
  const response = await POST(new Request("http://localhost/x", { method: "POST" }), {
    params: Promise.resolve({ id: String(id) }),
  });
  return { response, body: await response.json() };
}
async function callHide(id: number) {
  const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");
  const response = await POST(
    new Request("http://localhost/x", {
      method: "POST",
      body: JSON.stringify({ reasonType: "誤検出" }),
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
  return { response, body: await response.json() };
}
async function callBulkAdopt(body: unknown) {
  const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");
  const response = await POST(
    new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }),
  );
  return { response, body: await response.json() };
}
async function callSchedule(body: unknown = { scheduleDate: "2026-10-01" }) {
  const { POST } = await import("../app/api/manager/schedule/route");
  const response = await POST(
    new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }),
  );
  return { response, body: await response.json() };
}
async function callScheduleList() {
  const { GET } = await import("../app/api/manager/schedule/route");
  const response = await GET();
  return { response, body: await response.json() };
}
/**
 * 1on1予定はT_ONE_ON_ONE_SCHEDULEへ保存される。
 * 既存の期待値と同じ形（managerUserId・connectionIdの組）で、模擬テーブルから読み出す。
 */
async function scheduledManagers(date = "2026-10-01") {
  return (tables.T_ONE_ON_ONE_SCHEDULE ?? [])
    .filter((r) => (r.schedule_date as Date).toISOString().slice(0, 10) === date)
    .map((r) => ({
      managerUserId: r.manager_user_id as string,
      connectionId: r.connection_id as string,
    }));
}

// ---- テスト ----------------------------------------------------------------------------
describe("B-6：Aの管理者はAのConnectionの中だけを扱う（正常系）", () => {
  it("一覧：Aの配下メンバーの候補だけが返り、候補・配下の検索はCONN_Aに限定される", async () => {
    loginAs("user-mgr-a", TENANT_A, "oid-mgr-a");
    const { response, body } = await callList();

    expect(response.status).toBe(200);
    // 2は配下関係が終了済み、9・10はBのConnection（10はactorのoidがAの配下と同じ）
    expect(body.candidates.map((c: { id: number }) => c.id)).toEqual([1]);

    const candidateQuery = executed.find((e) => e.sql.startsWith('select * from "T_CANDIDATE"'))!;
    expect(candidateQuery.parameters).toEqual([CONN_A]);
    const orgQuery = executed.find((e) => e.sql.includes('from "M_ORG_RELATION"'))!;
    expect(orgQuery.sql).toContain('"connection_id" = @1');
    expect(orgQuery.parameters.slice(0, 2)).toEqual([CONN_A, "oid-mgr-a"]);
  });

  it("一覧：Bの管理者はBの配下メンバーの候補だけを取得できる", async () => {
    loginAs("user-mgr-b", TENANT_B, "oid-mgr-b");
    const { response, body } = await callList();
    expect(response.status).toBe(200);
    expect(body.candidates.map((c: { id: number }) => c.id)).toEqual([9]);
  });

  it("adopt：Aの候補を採用でき、UPDATEはCONN_Aに限定される", async () => {
    loginAs("user-mgr-a", TENANT_A, "oid-mgr-a");
    const { response, body } = await callAdopt(1);
    expect(response.status).toBe(200);
    expect(body.status).toBe("adopted");
    expect(statusOf(1)).toBe("adopted");
    expect(updates()).toHaveLength(1);
    expect(updates()[0]!.sql).toContain('"connection_id" = @2');
    expect(updates()[0]!.parameters).toEqual(["adopted", CONN_A, 1]);
  });

  it("hide：Aの候補を非表示にでき、UPDATEはCONN_Aに限定される", async () => {
    loginAs("user-mgr-a", TENANT_A, "oid-mgr-a");
    const { response } = await callHide(1);
    expect(response.status).toBe(200);
    expect(statusOf(1)).toBe("hidden_by_manager");
    expect(updates()).toHaveLength(1);
    expect(updates()[0]!.parameters).toContain(CONN_A);
    expect(updates()[0]!.parameters).not.toContain(CONN_B);
  });

  it("bulk-adopt：Aの候補だけの一括採用は成功する", async () => {
    loginAs("user-mgr-a", TENANT_A, "oid-mgr-a");
    const { response, body } = await callBulkAdopt({ candidateIds: [1] });
    expect(response.status).toBe(200);
    expect(body).toEqual({ status: "adopted", count: 1 });
    expect(statusOf(1)).toBe("adopted");
  });

  it("schedule：Aの配下を持つ管理者は登録でき、予定はCONN_Aとして保存される", async () => {
    loginAs("user-mgr-a", TENANT_A, "oid-mgr-a");
    const { response } = await callSchedule();
    expect(response.status).toBe(200);
    expect(await scheduledManagers()).toEqual([
      { managerUserId: "oid-mgr-a", connectionId: CONN_A },
    ]);
  });

  it("scheduleのINSERTは、connection_id・manager_user_idをサーバー側の解決値で発行する", async () => {
    loginAs("user-mgr-a", TENANT_A, "oid-mgr-a");
    await callSchedule();

    const ins = executed.find((e) => e.sql.startsWith('insert into "T_ONE_ON_ONE_SCHEDULE"'))!;
    expect(ins.sql).toContain('"connection_id"');
    expect(ins.sql).toContain('"manager_user_id"');
    expect(ins.parameters).toContain(CONN_A);
    expect(ins.parameters).toContain("oid-mgr-a");
    expect(ins.parameters).not.toContain(CONN_B);
  });

  it("schedule一覧は、解決したconnection_id・manager_user_idで絞り込んだ自分の予定だけを返す", async () => {
    tables.T_ONE_ON_ONE_SCHEDULE = [
      {
        schedule_id: "1",
        connection_id: CONN_A,
        manager_user_id: "oid-mgr-a",
        schedule_date: new Date("2026-10-01T00:00:00Z"),
      },
      {
        schedule_id: "2",
        connection_id: CONN_A,
        manager_user_id: "oid-mgr-other",
        schedule_date: new Date("2026-10-02T00:00:00Z"),
      },
      {
        schedule_id: "3",
        connection_id: CONN_B,
        manager_user_id: "oid-mgr-a",
        schedule_date: new Date("2026-10-03T00:00:00Z"),
      },
    ];
    loginAs("user-mgr-a", TENANT_A, "oid-mgr-a");

    const { response, body } = await callScheduleList();

    expect(response.status).toBe(200);
    expect(body.schedules).toEqual([{ scheduleId: 1, scheduleDate: "2026-10-01" }]);
    const sel = executed.find((e) => e.sql.includes('from "T_ONE_ON_ONE_SCHEDULE"'))!;
    expect(sel.sql).toContain('"connection_id" = @1');
    expect(sel.sql).toContain('"manager_user_id" = @2');
    expect(sel.parameters).toEqual([CONN_A, "oid-mgr-a"]);
  });

  it("schedule一覧のSQLはschedule_dateの昇順で発行され、結果も昇順になる（本物のKysely経路）", async () => {
    // 行の並びを日付の昇順とは別にしておく（SQL側で並べ替えられることを確認する）
    const mk = (id: string, day: string) => ({
      schedule_id: id,
      connection_id: CONN_A,
      manager_user_id: "oid-mgr-a",
      schedule_date: new Date(`2026-10-${day}T00:00:00Z`),
    });
    tables.T_ONE_ON_ONE_SCHEDULE = [mk("1", "09"), mk("2", "02"), mk("3", "31"), mk("4", "05")];
    loginAs("user-mgr-a", TENANT_A, "oid-mgr-a");

    const { response, body } = await callScheduleList();

    expect(response.status).toBe(200);
    expect(body.schedules.map((s: { scheduleDate: string }) => s.scheduleDate)).toEqual([
      "2026-10-02",
      "2026-10-05",
      "2026-10-09",
      "2026-10-31",
    ]);
    const sel = executed.find((e) => e.sql.includes('from "T_ONE_ON_ONE_SCHEDULE"'))!;
    expect(sel.sql).toContain('order by "schedule_date" asc');
  });
});

describe("B-6：AからBの候補は扱えない（Candidate境界）", () => {
  beforeEach(() => loginAs("user-mgr-a", TENANT_A, "oid-mgr-a"));

  it("adopt：Bの候補は404（このConnectionに存在しない候補）で、Bの行は更新されない", async () => {
    const { response } = await callAdopt(9);
    expect(response.status).toBe(404);
    expect(statusOf(9)).toBe("visible_to_manager");
    expect(updates()).toHaveLength(0);
  });

  it("adopt：actorのoidがAの配下と同じでも、Bの候補は404", async () => {
    const { response } = await callAdopt(10);
    expect(response.status).toBe(404);
    expect(statusOf(10)).toBe("visible_to_manager");
    expect(updates()).toHaveLength(0);
  });

  it("hide：Bの候補は404で、Bの行は更新されない", async () => {
    const { response } = await callHide(9);
    expect(response.status).toBe(404);
    expect(statusOf(9)).toBe("visible_to_manager");
    expect(updates()).toHaveLength(0);
  });

  it("bulk-adopt：A/B混在は既存のall-or-nothing方針どおり全体を404で拒否し、Aの候補も更新しない", async () => {
    const { response, body } = await callBulkAdopt({ candidateIds: [1, 9] });
    expect(response.status).toBe(404);
    expect(body.detail).toBe("candidateId=9");
    expect(statusOf(1)).toBe("visible_to_manager");
    expect(statusOf(9)).toBe("visible_to_manager");
    expect(updates()).toHaveLength(0);
  });
});

describe("B-6：配下メンバーはConnectionの中だけで判定される（Member境界）", () => {
  const today = new Date().toISOString();

  it("Kysely実装：Aの管理者の配下はAの関係だけ（Bにある同じmanager oidの関係・終了済みの関係は含まない）", async () => {
    const repository = new KyselyOrgRelationRepository(simulatedDb);
    expect(await repository.findMemberUserIds(CONN_A, "oid-mgr-a", today)).toEqual(["oid-mem-a1"]);
    expect(await repository.findMemberUserIds(CONN_B, "oid-mgr-a", today)).toEqual(["oid-mem-b1"]);
  });

  it("Kysely実装：valid_toの当日は有効、翌日は無効（functions側SQL実装と同じ日付単位の判定）", async () => {
    const repository = new KyselyOrgRelationRepository(simulatedDb);
    expect(
      await repository.findMemberUserIds(CONN_A, "oid-mgr-a", "2026-02-01T23:59:00.000Z"),
    ).toContain("oid-mem-a-old");
    expect(
      await repository.findMemberUserIds(CONN_A, "oid-mgr-a", "2026-02-02T00:00:00.000Z"),
    ).not.toContain("oid-mem-a-old");
  });

  it("schedule：配下関係がBのConnectionにしかない管理者は、Aでは管理者として扱われず403", async () => {
    loginAs("user-mgr-b-only", TENANT_A, "oid-mgr-b-only");
    const { response } = await callSchedule();
    expect(response.status).toBe(403);
    expect(await scheduledManagers()).toEqual([]);
  });

  it("role=adminでも配下がいなければ管理者として扱わない（roleは管理者判定に使わない）", async () => {
    loginAs("user-admin-a", TENANT_A, "oid-admin-a");
    expect((await callList()).body.candidates).toEqual([]);
    expect((await callSchedule()).response.status).toBe(403);
    expect((await callAdopt(1)).response.status).toBe(403);
    expect(statusOf(1)).toBe("visible_to_manager");
  });
});

const endpoints: [string, () => Promise<{ response: Response; body: unknown }>][] = [
  ["GET /api/manager/candidates", () => callList()],
  ["POST /api/manager/candidates/[id]/adopt", () => callAdopt(1)],
  ["POST /api/manager/candidates/[id]/hide", () => callHide(1)],
  ["POST /api/manager/candidates/bulk-adopt", () => callBulkAdopt({ candidateIds: [1] })],
  ["POST /api/manager/schedule", () => callSchedule()],
];

describe.each(endpoints)("B-6：認可失敗（%s）", (_name, call) => {
  const expectNoBusinessAccess = async () => {
    expect(businessQueries()).toHaveLength(0);
    expect(updates()).toHaveLength(0);
    expect(statusOf(1)).toBe("visible_to_manager");
    expect(await scheduledManagers()).toEqual([]);
  };

  it("未認証：401", async () => {
    const { response, body } = await call();
    expect(response.status).toBe(401);
    expect(body).toEqual({ error: "Unauthorized" });
    await expectNoBusinessAccess();
  });

  it("Membershipなし：403 MEMBERSHIP_NOT_FOUND", async () => {
    loginAs("user-without-membership", TENANT_A, "oid-x");
    const { response, body } = await call();
    expect(response.status).toBe(403);
    expect(body).toEqual({ error: "Forbidden", reason: "MEMBERSHIP_NOT_FOUND" });
    await expectNoBusinessAccess();
  });

  it("未登録Tenant：403 CONNECTION_NOT_REGISTERED", async () => {
    loginAs("user-mgr-a", TENANT_UNREGISTERED, "oid-mgr-a");
    const { response, body } = await call();
    expect(response.status).toBe(403);
    expect(body).toEqual({ error: "Forbidden", reason: "CONNECTION_NOT_REGISTERED" });
    await expectNoBusinessAccess();
  });

  it("M_USER未リンク：403 M_USER_NOT_LINKED", async () => {
    loginAs("user-unlinked", TENANT_A, "oid-u");
    const { response, body } = await call();
    expect(response.status).toBe(403);
    expect(body).toEqual({ error: "Forbidden", reason: "M_USER_NOT_LINKED" });
    await expectNoBusinessAccess();
  });

  it("別Connection：BのMembershipしかないユーザーがAテナントでログインしても403", async () => {
    loginAs("user-mgr-b", TENANT_A, "oid-mgr-b");
    const { response, body } = await call();
    expect(response.status).toBe(403);
    expect(body).toEqual({ error: "Forbidden", reason: "MEMBERSHIP_NOT_FOUND" });
    await expectNoBusinessAccess();
  });

  it("業務DB未設定：503", async () => {
    mockDb = undefined;
    loginAs("user-mgr-a", TENANT_A, "oid-mgr-a");
    const { response } = await call();
    expect(response.status).toBe(503);
    expect(statusOf(1)).toBe("visible_to_manager");
  });
});

describe("B-6：クライアント由来の値では認可対象を変更できない（偽装入力）", () => {
  const spoofHeaders = () =>
    new Headers({
      "x-connection-id": CONN_B,
      "x-tenant-id": TENANT_B,
      "x-user-id": "user-mgr-b",
      "x-manager-id": "oid-mgr-b",
      "x-m-user-id": "oid-mgr-b",
    });
  const expectNoBValues = () => {
    const allParams = executed.flatMap((e) => e.parameters);
    expect(allParams).not.toContain(CONN_B);
    expect(allParams).not.toContain("oid-mgr-b");
    expect(allParams).not.toContain("session-entra-object-id-not-used");
  };

  beforeEach(() => {
    loginAs("user-mgr-a", TENANT_A, "oid-mgr-a");
    mockRequestHeaders = spoofHeaders();
  });

  it("一覧：独自ヘッダー・クエリのconnection_id等を付けても、Aの候補だけが返る", async () => {
    const { response, body } = await callList(
      `?connectionId=${CONN_B}&connection_id=${CONN_B}&tenantId=${TENANT_B}&managerId=oid-mgr-b&userId=user-mgr-b`,
    );
    expect(response.status).toBe(200);
    expect(body.candidates.map((c: { id: number }) => c.id)).toEqual([1]);
    expectNoBValues();
  });

  it("bulk-adopt：bodyにconnection_id・managerUserId等を含めても、Bの候補は404で更新されない", async () => {
    const { response } = await callBulkAdopt({
      candidateIds: [9],
      connectionId: CONN_B,
      connection_id: CONN_B,
      tenantId: TENANT_B,
      managerUserId: "oid-mgr-b",
      userId: "user-mgr-b",
    });
    expect(response.status).toBe(404);
    expect(statusOf(9)).toBe("visible_to_manager");
    expect(updates()).toHaveLength(0);
    expectNoBValues();
  });

  it("adopt・hide：独自ヘッダーを付けても、Bの候補は404", async () => {
    expect((await callAdopt(9)).response.status).toBe(404);
    expect((await callHide(9)).response.status).toBe(404);
    expect(statusOf(9)).toBe("visible_to_manager");
    expectNoBValues();
  });

  it("schedule：bodyにconnection_id・managerUserIdを含めても、Aの管理者・CONN_Aとして保存される", async () => {
    const { response } = await callSchedule({
      scheduleDate: "2026-10-01",
      connectionId: CONN_B,
      managerUserId: "oid-mgr-b",
    });
    expect(response.status).toBe(200);
    expect(await scheduledManagers()).toEqual([
      { managerUserId: "oid-mgr-a", connectionId: CONN_A },
    ]);
    expectNoBValues();
  });
});
