/**
 * lib/kyselyCandidateRepository.ts（Web Track B-4）のテスト。
 *
 * 本物のKysely（MssqlQueryCompiler）が生成したSQLを、T_CANDIDATE・T_CANDIDATE_COUNTERPARTを
 * 模したテーブルで解釈して実行する（WHEREの等号条件・IN条件、UPDATEのSETを解釈する）。
 * 実DBには接続しない。connectionIdは固定値（B-1/B-2の解決結果には依存しない）。
 */
import { describe, it, expect, beforeEach } from "vitest";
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
import {
  KyselyCandidateRepository,
  CandidateNotFoundInConnectionError,
} from "../lib/kyselyCandidateRepository";

const CONN_A = "conn-aaaaaaaa";
const CONN_B = "conn-bbbbbbbb";
type Row = Record<string, unknown>;

function candidate(id: number, connectionId: string, actorUserId: string, extra: Row = {}): Row {
  return {
    candidate_id: String(id), // bigintは文字列で返る場合がある
    connection_id: connectionId,
    team_id: "team-1",
    channel_id: "chan-1",
    message_id: `msg-${id}`,
    signal_type: "reaction",
    actor_user_id: actorUserId,
    message_date: new Date("2026-09-25T02:21:12.497Z"),
    detected_at: new Date("2026-09-25T02:22:34.025Z"),
    action_detail: "行動",
    summary: "要約",
    evidence_text: "根拠",
    categories: JSON.stringify(["問題解決"]),
    confidence: "high",
    knowledge_candidate: false,
    suggested_questions: JSON.stringify(["質問1"]),
    status: "visible_to_manager",
    self_review_deadline: new Date("2026-09-28T00:00:00.000Z"),
    self_use_flag: false,
    hide_reason_type: null,
    hide_reason_note: null,
    hidden_by: null,
    deleted_at: null,
    ...extra,
  };
}

let tables: Record<"T_CANDIDATE" | "T_CANDIDATE_COUNTERPART", Row[]>;
const executed: { sql: string; parameters: readonly unknown[] }[] = [];

/** Kyselyが生成したSQLのWHERE句（"col" = @n、"col" in (@a, @b)）を行の条件に変換する */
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
    const table = /"(T_CANDIDATE(?:_COUNTERPART)?)"/.exec(sql)![1] as keyof typeof tables;
    if (sql.startsWith("select")) {
      const where = sql.split(" where ")[1] ?? "";
      const rows = tables[table].filter(whereMatcher(where, parameters));
      const cols = /^select (.*?) from/.exec(sql)![1]!;
      const projected =
        cols === "*"
          ? rows.map((r) => ({ ...r }))
          : rows.map((r) =>
              Object.fromEntries([...cols.matchAll(/"(\w+)"/g)].map((m) => [m[1]!, r[m[1]!]])),
            );
      return { rows: projected as R[] };
    }
    if (sql.startsWith("update")) {
      const [setPart, wherePart] = sql.split(" where ");
      const sets = [...setPart!.matchAll(/"(\w+)" = @(\d+)/g)].map(
        (m) => [m[1]!, parameters[Number(m[2]) - 1]] as const,
      );
      const match = whereMatcher(wherePart ?? "", parameters);
      let n = 0;
      for (const r of tables[table]) {
        if (match(r)) {
          for (const [c, v] of sets) r[c] = v;
          n++;
        }
      }
      return { rows: [], numAffectedRows: BigInt(n) };
    }
    throw new Error(`unexpected SQL: ${sql}`);
  }
  async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error("not supported");
  }
}
/**
 * トランザクションを模擬する。BEGINで模擬テーブルの内容を控え、ROLLBACKで戻す
 * （no-opのままでは「失敗時に部分更新が残らない」ことを検証できないため）。
 */
const txEvents: string[] = [];
let txSnapshot: typeof tables | null = null;
class SimulatedDriver implements Driver {
  async init() {}
  async acquireConnection() {
    return new SimulatedConnection();
  }
  async beginTransaction() {
    txEvents.push("begin");
    txSnapshot = {
      T_CANDIDATE: tables.T_CANDIDATE.map((r) => ({ ...r })),
      T_CANDIDATE_COUNTERPART: tables.T_CANDIDATE_COUNTERPART.map((r) => ({ ...r })),
    };
  }
  async commitTransaction() {
    txEvents.push("commit");
    txSnapshot = null;
  }
  async rollbackTransaction() {
    txEvents.push("rollback");
    if (txSnapshot) tables = txSnapshot;
    txSnapshot = null;
  }
  async releaseConnection() {}
  async destroy() {}
}
const db = new Kysely<WebDatabase>({
  dialect: {
    createAdapter: () => new MssqlAdapter(),
    createDriver: () => new SimulatedDriver(),
    createIntrospector: (k) => new MssqlIntrospector(k),
    createQueryCompiler: () => new MssqlQueryCompiler(),
  },
});
const repo = new KyselyCandidateRepository(db);

beforeEach(() => {
  executed.length = 0;
  txEvents.length = 0;
  txSnapshot = null;
  tables = {
    T_CANDIDATE: [
      candidate(1, CONN_A, "user-shared-id"),
      candidate(2, CONN_A, "user-a2"),
      candidate(9, CONN_B, "user-shared-id"),
      candidate(10, CONN_B, "user-b2", { status: "pending_self_review" }),
    ],
    T_CANDIDATE_COUNTERPART: [
      { candidate_id: "1", connection_id: CONN_A, user_id: "cp-a" },
      { candidate_id: "9", connection_id: CONN_B, user_id: "cp-b" },
      // 誤って別Connectionで登録された相手（Connection Aの候補1に、Connection Bの行）
      { candidate_id: "1", connection_id: CONN_B, user_id: "cp-leak" },
    ],
  };
});

/** 実行されたすべてのSQLが、指定したconnection_idで絞り込まれていることを確認する */
function expectAllQueriesScopedTo(connectionId: string) {
  expect(executed.length).toBeGreaterThan(0);
  for (const e of executed) {
    const m = /"connection_id" = @(\d+)/.exec(e.sql);
    expect(m, e.sql).not.toBeNull();
    expect(e.parameters[Number(m![1]) - 1]).toBe(connectionId);
  }
}

describe("KyselyCandidateRepository：Connection境界（B-4）", () => {
  it("findAll：指定したConnectionの候補だけを返す（A/Bそれぞれ）", async () => {
    const a = await repo.findAll(CONN_A);
    expect(a.map((c) => c.candidateId).sort()).toEqual([1, 2]);
    expectAllQueriesScopedTo(CONN_A);

    executed.length = 0;
    const b = await repo.findAll(CONN_B);
    expect(b.map((c) => c.candidateId).sort()).toEqual([10, 9].sort());
    expectAllQueriesScopedTo(CONN_B);
  });

  it("findById：別Connectionの候補IDはundefined（存在しないものとして扱う）", async () => {
    expect(await repo.findById(CONN_A, 9)).toBeUndefined();
    const b = await repo.findById(CONN_B, 9);
    expect(b?.candidateId).toBe(9);
    expect(b?.connectionId).toBe(CONN_B);
  });

  it("findByActorUserId：同じuser_idが両Connectionにあっても、指定Connectionの候補だけを返す", async () => {
    const a = await repo.findByActorUserId(CONN_A, "user-shared-id");
    expect(a.map((c) => [c.candidateId, c.connectionId])).toEqual([[1, CONN_A]]);
    expectAllQueriesScopedTo(CONN_A);
  });

  it("updateStatus：別Connectionの候補は更新せずエラー、同じConnectionなら更新する", async () => {
    await expect(repo.updateStatus(CONN_A, 9, "adopted")).rejects.toBeInstanceOf(
      CandidateNotFoundInConnectionError,
    );
    expect(tables.T_CANDIDATE.find((r) => r.candidate_id === "9")!.status).toBe(
      "visible_to_manager",
    );

    await repo.updateStatus(CONN_B, 9, "adopted");
    expect(tables.T_CANDIDATE.find((r) => r.candidate_id === "9")!.status).toBe("adopted");
    expect(tables.T_CANDIDATE.find((r) => r.candidate_id === "1")!.status).toBe(
      "visible_to_manager",
    );
  });

  it("hideByManager：別Connectionの候補は更新せずエラー、同じConnectionなら非表示の4項目を更新する", async () => {
    await expect(repo.hideByManager(CONN_A, 9, "誤検出", "メモ")).rejects.toBeInstanceOf(
      CandidateNotFoundInConnectionError,
    );
    const b9 = () => tables.T_CANDIDATE.find((r) => r.candidate_id === "9")!;
    expect(b9().hidden_by).toBeNull();

    await repo.hideByManager(CONN_B, 9, "誤検出", "メモ");
    expect(b9()).toMatchObject({
      status: "hidden_by_manager",
      hide_reason_type: "誤検出",
      hide_reason_note: "メモ",
      hidden_by: "manager",
    });
    const updates = executed.filter((e) => e.sql.startsWith("update"));
    for (const u of updates) expect(u.sql).toContain('"connection_id" = @');
  });

  it("hideByManager：理由メモ省略時はNULLを設定する", async () => {
    await repo.hideByManager(CONN_A, 2, "対象外");
    expect(tables.T_CANDIDATE.find((r) => r.candidate_id === "2")!.hide_reason_note).toBeNull();
  });

  it("候補の相手（counterpart）も同じConnectionの行だけを使う（別Connectionの行は混ざらない）", async () => {
    const a1 = await repo.findById(CONN_A, 1);
    expect(a1?.counterpartUserIds).toEqual(["cp-a"]);
    const cpQuery = executed.find((e) => e.sql.includes('"T_CANDIDATE_COUNTERPART"'))!;
    expect(cpQuery.sql).toContain('"connection_id" = @1');
    expect(cpQuery.sql).toContain('"candidate_id" in (');
    expect(cpQuery.parameters[0]).toBe(CONN_A);
  });

  it("候補が0件の場合、相手の検索を行わず空配列を返す", async () => {
    tables.T_CANDIDATE = [];
    expect(await repo.findAll(CONN_A)).toEqual([]);
    expect(executed.filter((e) => e.sql.includes("T_CANDIDATE_COUNTERPART"))).toHaveLength(0);
  });
});

describe("KyselyCandidateRepository：updateStatusBulk（一括更新）", () => {
  const statusOf = (id: number) =>
    tables.T_CANDIDATE.find((r) => r.candidate_id === String(id))?.status;
  const updates = () => executed.filter((e) => e.sql.startsWith("update"));

  it("1件：UPDATEは1文で、IN句とconnection_idで絞り込まれる", async () => {
    await repo.updateStatusBulk(CONN_A, [1], "adopted");

    expect(statusOf(1)).toBe("adopted");
    expect(updates()).toHaveLength(1);
    expect(updates()[0]!.sql).toContain('"connection_id" = @');
    expect(updates()[0]!.sql).toContain('"candidate_id" in (');
    expect(updates()[0]!.parameters).toEqual(["adopted", CONN_A, 1]);
  });

  it("複数件：候補ごとに繰り返さず、1文のUPDATEですべて更新する", async () => {
    await repo.updateStatusBulk(CONN_A, [1, 2], "adopted");

    expect([statusOf(1), statusOf(2)]).toEqual(["adopted", "adopted"]);
    expect(updates()).toHaveLength(1);
    expect(updates()[0]!.parameters).toEqual(["adopted", CONN_A, 1, 2]);
    // 別Connectionの候補は対象外のまま
    expect(statusOf(9)).toBe("visible_to_manager");
  });

  it("重複したIDを指定しても、重複を除いた件数で判定し正常に更新する", async () => {
    await repo.updateStatusBulk(CONN_A, [1, 1, 2], "adopted");

    expect([statusOf(1), statusOf(2)]).toEqual(["adopted", "adopted"]);
    expect(updates()[0]!.parameters).toEqual(["adopted", CONN_A, 1, 2]);
  });

  it("重要：別Connectionの候補が混ざると、同じConnectionの候補も含めて1件も更新されない（ROLLBACK）", async () => {
    await expect(repo.updateStatusBulk(CONN_A, [1, 2, 9], "adopted")).rejects.toBeInstanceOf(
      CandidateNotFoundInConnectionError,
    );

    // 部分更新が残らないこと（H4の解消点）
    expect(statusOf(1)).toBe("visible_to_manager");
    expect(statusOf(2)).toBe("visible_to_manager");
    expect(statusOf(9)).toBe("visible_to_manager");
    expect(txEvents).toEqual(["begin", "rollback"]);
  });

  it("存在しない候補IDが混ざる場合も、1件も更新されない", async () => {
    await expect(repo.updateStatusBulk(CONN_A, [1, 999999], "adopted")).rejects.toBeInstanceOf(
      CandidateNotFoundInConnectionError,
    );
    expect(statusOf(1)).toBe("visible_to_manager");
    expect(txEvents).toEqual(["begin", "rollback"]);
  });

  it("全件更新できた場合はCOMMITされる", async () => {
    await repo.updateStatusBulk(CONN_A, [1, 2], "adopted");
    expect(txEvents).toEqual(["begin", "commit"]);
  });

  it("空配列：SQLを発行せず、トランザクションも開始しない", async () => {
    await repo.updateStatusBulk(CONN_A, [], "adopted");
    expect(executed).toHaveLength(0);
    expect(txEvents).toHaveLength(0);
  });

  it("IN句の上限（1000件）を超える場合：分割するが、単一トランザクション内で実行する", async () => {
    const ids = Array.from({ length: 1500 }, (_, i) => 1000 + i);
    tables.T_CANDIDATE = ids.map((id) => candidate(id, CONN_A, "user-a2"));

    await repo.updateStatusBulk(CONN_A, ids, "adopted");

    // 1000件ずつ2文に分割される
    expect(updates()).toHaveLength(2);
    expect(updates()[0]!.parameters).toHaveLength(2 + 1000);
    expect(updates()[1]!.parameters).toHaveLength(2 + 500);
    // 分割しても、確定・巻き戻しは全体で1回（部分確定しない）
    expect(txEvents).toEqual(["begin", "commit"]);
    // どのUPDATEにもConnection境界が付く
    for (const u of updates()) {
      expect(u.sql).toContain('"connection_id" = @');
      expect(u.parameters[1]).toBe(CONN_A);
    }
    expect(tables.T_CANDIDATE.every((r) => r.status === "adopted")).toBe(true);
  });

  it("上限を超える分割時に後半が対象外でも、前半のバッチだけが確定することはない", async () => {
    const ids = Array.from({ length: 1500 }, (_, i) => 1000 + i);
    // 後半バッチに、別Connectionの候補を混ぜる
    tables.T_CANDIDATE = ids.map((id) => candidate(id, id >= 2000 ? CONN_B : CONN_A, "user-a2"));

    await expect(repo.updateStatusBulk(CONN_A, ids, "adopted")).rejects.toBeInstanceOf(
      CandidateNotFoundInConnectionError,
    );

    expect(updates()).toHaveLength(2);
    expect(txEvents).toEqual(["begin", "rollback"]);
    // 前半（CONN_A・1000件）も巻き戻る
    expect(tables.T_CANDIDATE.every((r) => r.status === "visible_to_manager")).toBe(true);
  });
});

describe("KyselyCandidateRepository：行→CandidateRecordの変換", () => {
  it("bigintの文字列を数値へ、日時をISO文字列へ、JSON列を配列へ、NULLをundefinedへ変換する", async () => {
    const r = await repo.findById(CONN_A, 1);
    expect(r).toEqual({
      candidateId: 1,
      teamId: "team-1",
      channelId: "chan-1",
      messageId: "msg-1",
      signalType: "reaction",
      actorUserId: "user-shared-id",
      actorDisplayName: "",
      counterpartUserIds: ["cp-a"],
      messageDate: "2026-09-25T02:21:12.497Z",
      detectedAt: "2026-09-25T02:22:34.025Z",
      selfReviewDeadline: "2026-09-28T00:00:00.000Z",
      sourceText: "",
      actionDetail: "行動",
      summary: "要約",
      evidenceText: "根拠",
      categories: ["問題解決"],
      confidence: "high",
      knowledgeCandidate: false,
      suggestedQuestions: ["質問1"],
      selfUseFlag: false,
      status: "visible_to_manager",
      hideReasonType: undefined,
      hideReasonNote: undefined,
      hiddenBy: undefined,
      deletedAt: undefined,
      connectionId: CONN_A,
    });
  });
});
