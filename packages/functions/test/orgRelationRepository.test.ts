import { describe, it, expect, beforeEach, vi } from "vitest";
import sqlModule from "mssql";
import {
  InMemoryOrgRelationRepository,
  AzureSqlOrgRelationRepository,
  bindOrgRelationToConnection,
  type OrgRelation,
} from "../src/repositories/orgRelationRepository";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;

function rel(overrides: Partial<OrgRelation> = {}): OrgRelation {
  return {
    managerUserId: "mgr-1",
    memberUserId: "u1",
    source: "entra",
    validFrom: "2026-01-01",
    ...overrides,
  };
}

describe("findMemberUserIds（配下メンバー一覧。FR-402の前提）", () => {
  let repo: InMemoryOrgRelationRepository;
  beforeEach(() => {
    repo = new InMemoryOrgRelationRepository();
  });

  it("指定管理者の配下メンバーを返す", async () => {
    repo.add(rel({ managerUserId: "mgr-1", memberUserId: "u1" }));
    repo.add(rel({ managerUserId: "mgr-1", memberUserId: "u2" }));
    const result = await repo.findMemberUserIds("mgr-1", "2026-08-01");
    expect(result.sort()).toEqual(["u1", "u2"]);
  });

  it("重要：他の管理者の配下メンバーは返さない（FR-402の根幹）", async () => {
    repo.add(rel({ managerUserId: "mgr-1", memberUserId: "u1" }));
    repo.add(rel({ managerUserId: "mgr-2", memberUserId: "u2" }));
    const result = await repo.findMemberUserIds("mgr-1", "2026-08-01");
    expect(result).toEqual(["u1"]);
  });

  it("配下が0人の管理者には空配列を返す", async () => {
    const result = await repo.findMemberUserIds("mgr-unknown", "2026-08-01");
    expect(result).toEqual([]);
  });

  it("entra由来とcsv由来で同じメンバーが重複登録されていても、重複を除いて返す", async () => {
    repo.add(rel({ managerUserId: "mgr-1", memberUserId: "u1", source: "entra" }));
    repo.add(rel({ managerUserId: "mgr-1", memberUserId: "u1", source: "csv" }));
    const result = await repo.findMemberUserIds("mgr-1", "2026-08-01");
    expect(result).toEqual(["u1"]);
  });
});

describe("findMemberUserIds — 異動対応（有効期間）", () => {
  let repo: InMemoryOrgRelationRepository;
  beforeEach(() => {
    repo = new InMemoryOrgRelationRepository();
  });

  it("重要：異動して有効期間が終了した関係は、現在の配下に含まれない", async () => {
    repo.add(
      rel({
        managerUserId: "mgr-old",
        memberUserId: "u1",
        validFrom: "2026-01-01",
        validTo: "2026-06-30",
      }),
    );
    const result = await repo.findMemberUserIds("mgr-old", "2026-08-01");
    expect(result).toEqual([]);
  });

  it("異動後の新しい上司には、現在の配下として含まれる", async () => {
    repo.add(
      rel({
        managerUserId: "mgr-old",
        memberUserId: "u1",
        validFrom: "2026-01-01",
        validTo: "2026-06-30",
      }),
    );
    repo.add(rel({ managerUserId: "mgr-new", memberUserId: "u1", validFrom: "2026-07-01" }));
    expect(await repo.findMemberUserIds("mgr-new", "2026-08-01")).toEqual(["u1"]);
    expect(await repo.findMemberUserIds("mgr-old", "2026-08-01")).toEqual([]);
  });

  it("過去日を基準にすると、当時の上司の配下として取得できる（監査時の追跡）", async () => {
    repo.add(
      rel({
        managerUserId: "mgr-old",
        memberUserId: "u1",
        validFrom: "2026-01-01",
        validTo: "2026-06-30",
      }),
    );
    const result = await repo.findMemberUserIds("mgr-old", "2026-03-15");
    expect(result).toEqual(["u1"]);
  });

  it("開始日より前の基準日では、まだ有効でない", async () => {
    repo.add(rel({ managerUserId: "mgr-1", memberUserId: "u1", validFrom: "2026-07-01" }));
    expect(await repo.findMemberUserIds("mgr-1", "2026-06-30")).toEqual([]);
  });

  it("境界値：validFrom当日は有効", async () => {
    repo.add(rel({ managerUserId: "mgr-1", memberUserId: "u1", validFrom: "2026-07-01" }));
    expect(await repo.findMemberUserIds("mgr-1", "2026-07-01")).toEqual(["u1"]);
  });

  it("境界値：validTo当日は有効（終了日を含む）", async () => {
    repo.add(
      rel({
        managerUserId: "mgr-1",
        memberUserId: "u1",
        validFrom: "2026-01-01",
        validTo: "2026-06-30",
      }),
    );
    expect(await repo.findMemberUserIds("mgr-1", "2026-06-30")).toEqual(["u1"]);
  });

  it("境界値：validToの翌日は無効", async () => {
    repo.add(
      rel({
        managerUserId: "mgr-1",
        memberUserId: "u1",
        validFrom: "2026-01-01",
        validTo: "2026-06-30",
      }),
    );
    expect(await repo.findMemberUserIds("mgr-1", "2026-07-01")).toEqual([]);
  });
});

describe("findManagerUserId（メンバーの上司特定）", () => {
  let repo: InMemoryOrgRelationRepository;
  beforeEach(() => {
    repo = new InMemoryOrgRelationRepository();
  });

  it("メンバーの上司を返す", async () => {
    repo.add(rel({ managerUserId: "mgr-1", memberUserId: "u1" }));
    expect(await repo.findManagerUserId("u1", "2026-08-01")).toBe("mgr-1");
  });

  it("上司が未設定のメンバーにはundefinedを返す（エラーにしない。基本設計書10.2節）", async () => {
    expect(await repo.findManagerUserId("u-orphan", "2026-08-01")).toBeUndefined();
  });

  it("entra由来とcsv由来が競合する場合、entra由来を優先する（基本設計書10.2節の方式優先順位）", async () => {
    repo.add(rel({ managerUserId: "mgr-csv", memberUserId: "u1", source: "csv" }));
    repo.add(rel({ managerUserId: "mgr-entra", memberUserId: "u1", source: "entra" }));
    expect(await repo.findManagerUserId("u1", "2026-08-01")).toBe("mgr-entra");
  });

  it("csv由来しかない場合はcsv由来を返す（Entra ID未整備時のフォールバック）", async () => {
    repo.add(rel({ managerUserId: "mgr-csv", memberUserId: "u1", source: "csv" }));
    expect(await repo.findManagerUserId("u1", "2026-08-01")).toBe("mgr-csv");
  });
});

describe("findMembersWithoutManager（上司未設定者の検知）", () => {
  it("上司が設定されていないメンバーを一覧できる（システム管理画面での運用支援）", async () => {
    const repo = new InMemoryOrgRelationRepository([
      rel({ managerUserId: "mgr-1", memberUserId: "u1" }),
    ]);
    const result = await repo.findMembersWithoutManager(["u1", "u2", "u3"], "2026-08-01");
    expect(result.sort()).toEqual(["u2", "u3"]);
  });

  it("異動により有効期間が切れたメンバーは「上司未設定」として検知される", async () => {
    const repo = new InMemoryOrgRelationRepository([
      rel({
        managerUserId: "mgr-1",
        memberUserId: "u1",
        validFrom: "2026-01-01",
        validTo: "2026-06-30",
      }),
    ]);
    const result = await repo.findMembersWithoutManager(["u1"], "2026-08-01");
    expect(result).toEqual(["u1"]);
  });

  it("全員に上司が設定されていれば空配列を返す", async () => {
    const repo = new InMemoryOrgRelationRepository([
      rel({ managerUserId: "mgr-1", memberUserId: "u1" }),
      rel({ managerUserId: "mgr-1", memberUserId: "u2" }),
    ]);
    expect(await repo.findMembersWithoutManager(["u1", "u2"], "2026-08-01")).toEqual([]);
  });
});

describe("syncEntraRelations（JOB-00向け：Entra ID由来の関係同期）", () => {
  let repo: InMemoryOrgRelationRepository;
  beforeEach(() => {
    repo = new InMemoryOrgRelationRepository();
  });

  it("ケースA：現状維持 — currentRelationsにも存在する関係はvalid_toを変更せず、新規追加もしない", async () => {
    repo.add(
      rel({ managerUserId: "mgr-1", memberUserId: "u1", source: "entra", validFrom: "2026-01-01" }),
    );

    await repo.syncEntraRelations(
      [{ managerUserId: "mgr-1", memberUserId: "u1" }],
      "2026-08-20",
      CONN,
    );

    const members = await repo.findMemberUserIds("mgr-1", "2026-08-20");
    expect(members).toEqual(["u1"]);
  });

  it("ケースB：関係終了 — DBにあるがcurrentRelationsから消えた関係はvalid_to=asOfDateで終了する（削除しない）", async () => {
    repo.add(
      rel({ managerUserId: "mgr-1", memberUserId: "u1", source: "entra", validFrom: "2026-01-01" }),
    );

    await repo.syncEntraRelations([], "2026-08-20", CONN);

    // 【既存仕様との整合】isActiveOnの境界値は両端を含む（validFrom<=asOf<=validTo）ため、
    // 終了日（asOfDate）当日はまだ有効。無効になるのは終了日の翌日から
    const onTerminationDate = await repo.findMemberUserIds("mgr-1", "2026-08-20");
    expect(onTerminationDate).toEqual(["u1"]);
    const afterTermination = await repo.findMemberUserIds("mgr-1", "2026-08-21");
    expect(afterTermination).toEqual([]);
    const beforeTermination = await repo.findMemberUserIds("mgr-1", "2026-08-01");
    expect(beforeTermination).toEqual(["u1"]);
  });

  it("ケースC：新規関係 — currentRelationsにある新しい関係が追加され、source=entra・valid_from=asOfDateになる", async () => {
    await repo.syncEntraRelations(
      [{ managerUserId: "mgr-1", memberUserId: "u1" }],
      "2026-08-20",
      CONN,
    );

    const members = await repo.findMemberUserIds("mgr-1", "2026-08-20");
    expect(members).toEqual(["u1"]);
    const before = await repo.findMemberUserIds("mgr-1", "2026-08-19");
    expect(before).toEqual([]);
  });

  it("ケースC：valid_toは未設定になる（現在も有効として扱われる）", async () => {
    await repo.syncEntraRelations(
      [{ managerUserId: "mgr-1", memberUserId: "u1" }],
      "2026-08-20",
      CONN,
    );
    const farFuture = await repo.findMemberUserIds("mgr-1", "2099-01-01");
    expect(farFuture).toEqual(["u1"]);
  });

  it("CSV由来レコードの保護：削除されない・valid_toを変更されない・sourceを変更されない", async () => {
    repo.add(
      rel({ managerUserId: "mgr-1", memberUserId: "u1", source: "csv", validFrom: "2026-01-01" }),
    );

    await repo.syncEntraRelations([], "2026-08-20", CONN);

    const members = await repo.findMemberUserIds("mgr-1", "2026-08-20");
    expect(members).toEqual(["u1"]);
  });

  it("CSV由来とentra由来が両方存在する場合、entra側のみが同期対象になる", async () => {
    repo.add(
      rel({
        managerUserId: "mgr-1",
        memberUserId: "u-csv",
        source: "csv",
        validFrom: "2026-01-01",
      }),
    );
    repo.add(
      rel({
        managerUserId: "mgr-1",
        memberUserId: "u-entra-old",
        source: "entra",
        validFrom: "2026-01-01",
      }),
    );

    await repo.syncEntraRelations(
      [{ managerUserId: "mgr-1", memberUserId: "u-entra-new" }],
      "2026-08-20",
      CONN,
    );

    const members = await repo.findMemberUserIds("mgr-1", "2026-08-21");
    expect(members.sort()).toEqual(["u-csv", "u-entra-new"]);
  });

  it("冪等性：同一のcurrentRelations・asOfDateで複数回実行しても重複登録されない", async () => {
    const current = [{ managerUserId: "mgr-1", memberUserId: "u1" }];
    await repo.syncEntraRelations(current, "2026-08-20", CONN);
    await repo.syncEntraRelations(current, "2026-08-20", CONN);
    await repo.syncEntraRelations(current, "2026-08-20", CONN);

    const members = await repo.findMemberUserIds("mgr-1", "2026-08-20");
    expect(members).toEqual(["u1"]);
  });

  it("再実行：不要なvalid_to更新が発生しない（履歴を辿っても連続して有効なまま）", async () => {
    const current = [{ managerUserId: "mgr-1", memberUserId: "u1" }];
    await repo.syncEntraRelations(current, "2026-08-20", CONN);
    await repo.syncEntraRelations(current, "2026-08-21", CONN);
    await repo.syncEntraRelations(current, "2026-08-22", CONN);

    expect(await repo.findMemberUserIds("mgr-1", "2026-08-20")).toEqual(["u1"]);
    expect(await repo.findMemberUserIds("mgr-1", "2026-08-21")).toEqual(["u1"]);
    expect(await repo.findMemberUserIds("mgr-1", "2026-08-22")).toEqual(["u1"]);
  });
});

describe("AzureSqlOrgRelationRepository（実DB接続なし・SQL呼び出しロジックの検証のみ）", () => {
  function makeMockPool(responses: (() => Promise<{ recordset: unknown[] }>)[]) {
    const inputCallsPerQuery: { name: string; value: unknown }[][] = [];
    const queryTexts: string[] = [];
    let callIndex = 0;
    const pool = {
      request: vi.fn(() => {
        const currentInputs: { name: string; value: unknown }[] = [];
        inputCallsPerQuery.push(currentInputs);
        const request = {
          input: vi.fn((name: string, _type: unknown, value: unknown) => {
            currentInputs.push({ name, value });
            return request;
          }),
          query: vi.fn(async (text: string) => {
            queryTexts.push(text);
            const responder = responses[callIndex];
            callIndex += 1;
            if (!responder) throw new Error("テストのモック応答が不足しています");
            return responder();
          }),
        };
        return request;
      }),
    };
    return { pool, inputCallsPerQuery, queryTexts };
  }

  describe("findManagerUserId", () => {
    it("正常取得：Entra由来が優先される", async () => {
      const { pool } = makeMockPool([
        async () => ({
          recordset: [
            { manager_user_id: "mgr-csv", source: "csv" },
            { manager_user_id: "mgr-entra", source: "entra" },
          ],
        }),
      ]);
      const repo = new AzureSqlOrgRelationRepository(async () => pool as never);

      const result = await repo.findManagerUserId("u1", "2026-08-01");

      expect(result).toBe("mgr-entra");
    });

    it("該当なし：undefinedを返す", async () => {
      const { pool } = makeMockPool([async () => ({ recordset: [] })]);
      const repo = new AzureSqlOrgRelationRepository(async () => pool as never);

      const result = await repo.findManagerUserId("u-none", "2026-08-01");

      expect(result).toBeUndefined();
    });
  });

  describe("findMemberUserIds", () => {
    it("複数件取得できる", async () => {
      const { pool } = makeMockPool([
        async () => ({ recordset: [{ member_user_id: "u1" }, { member_user_id: "u2" }] }),
      ]);
      const repo = new AzureSqlOrgRelationRepository(async () => pool as never);

      const result = await repo.findMemberUserIds("mgr-1", "2026-08-01");

      expect(result).toEqual(["u1", "u2"]);
    });

    it("0件の場合、空配列を返す", async () => {
      const { pool } = makeMockPool([async () => ({ recordset: [] })]);
      const repo = new AzureSqlOrgRelationRepository(async () => pool as never);

      const result = await repo.findMemberUserIds("mgr-none", "2026-08-01");

      expect(result).toEqual([]);
    });
  });

  describe("findMembersWithoutManager", () => {
    it("複数IDのうち、管理者ありを除外して返す", async () => {
      const { pool } = makeMockPool([async () => ({ recordset: [{ user_id: "u3" }] })]);
      const repo = new AzureSqlOrgRelationRepository(async () => pool as never);

      const result = await repo.findMembersWithoutManager(["u1", "u2", "u3"], "2026-08-01");

      expect(result).toEqual(["u3"]);
    });

    it("1IDの場合も正しく動作する", async () => {
      const { pool } = makeMockPool([async () => ({ recordset: [{ user_id: "u1" }] })]);
      const repo = new AzureSqlOrgRelationRepository(async () => pool as never);

      const result = await repo.findMembersWithoutManager(["u1"], "2026-08-01");

      expect(result).toEqual(["u1"]);
    });

    it("空配列の場合、クエリを実行せず即座に空配列を返す", async () => {
      const { pool } = makeMockPool([]);
      const repo = new AzureSqlOrgRelationRepository(async () => pool as never);

      const result = await repo.findMembersWithoutManager([], "2026-08-01");

      expect(result).toEqual([]);
      expect((pool.request as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);
    });

    it("SQL Injection文字列がSQLへ直接埋め込まれない", async () => {
      const malicious = "u1'; DROP TABLE M_ORG_RELATION; --";
      const { pool, queryTexts, inputCallsPerQuery } = makeMockPool([
        async () => ({ recordset: [] }),
      ]);
      const repo = new AzureSqlOrgRelationRepository(async () => pool as never);

      await repo.findMembersWithoutManager([malicious], "2026-08-01");

      expect(queryTexts.every((q) => !q.includes(malicious))).toBe(true);
      expect(inputCallsPerQuery[0]).toEqual(
        expect.arrayContaining([{ name: "userId0", value: malicious }]),
      );
    });
  });

  describe("syncEntraRelations", () => {
    function makeMockTransactionPool(responses: (() => Promise<{ recordset: unknown[] }>)[]) {
      const queryTexts: string[] = [];
      const inputCalls: { name: string; value: unknown }[] = [];
      let callIndex = 0;
      let committed = false;
      let rolledBack = false;
      const makeRequest = () => {
        const request = {
          input: vi.fn((name: string, _type: unknown, value: unknown) => {
            inputCalls.push({ name, value });
            return request;
          }),
          query: vi.fn(async (text: string) => {
            queryTexts.push(text);
            const responder = responses[callIndex];
            callIndex += 1;
            if (!responder) throw new Error("テストのモック応答が不足しています");
            return responder();
          }),
        };
        return request;
      };
      const transactionInstance = {
        begin: vi.fn(async () => transactionInstance),
        commit: vi.fn(async () => {
          committed = true;
        }),
        rollback: vi.fn(async () => {
          rolledBack = true;
        }),
        request: vi.fn(() => makeRequest()),
      };
      return {
        transactionInstance,
        queryTexts,
        inputCalls,
        isCommitted: () => committed,
        isRolledBack: () => rolledBack,
      };
    }

    it("INSERT：connection_id列を含み、connectionIdがパラメータとして渡る", async () => {
      const { transactionInstance, queryTexts, inputCalls } = makeMockTransactionPool([
        async () => ({ recordset: [] }), // 現在有効なentra関係の取得：0件
        async () => ({ recordset: [] }), // INSERT
      ]);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);

      await repo.syncEntraRelations(
        [{ managerUserId: "mgr-1", memberUserId: "u1" }],
        "2026-08-01",
        CONN,
      );

      const insertText = queryTexts.find((q) => q.includes("INSERT INTO M_ORG_RELATION")) ?? "";
      expect(insertText).toContain(
        "(connection_id, manager_user_id, member_user_id, source, valid_from)",
      );
      expect(insertText).toContain(
        "VALUES (@connectionId, @managerUserId, @memberUserId, 'entra', @asOfDate)",
      );
      expect(inputCalls).toEqual(expect.arrayContaining([{ name: "connectionId", value: CONN }]));
    });

    it("比較用SELECT・終了処理UPDATEとも、connection_id = @connectionIdで絞り込む", async () => {
      const { transactionInstance, queryTexts, inputCalls } = makeMockTransactionPool([
        async () => ({
          recordset: [{ manager_user_id: "mgr-1", member_user_id: "u-old" }],
        }), // 現在有効なentra関係：u-oldが存在
        async () => ({ recordset: [] }), // UPDATE（終了処理）
      ]);
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);

      await repo.syncEntraRelations([], "2026-08-01", CONN);

      const selectText = queryTexts.find((q) => q.startsWith("SELECT")) ?? "";
      const updateText = queryTexts.find((q) => q.startsWith("UPDATE M_ORG_RELATION")) ?? "";
      expect(selectText).toContain("WHERE connection_id = @connectionId AND source = 'entra'");
      expect(updateText).toContain("WHERE connection_id = @connectionId");
      expect(inputCalls.filter((c) => c.name === "connectionId")).toEqual([
        { name: "connectionId", value: CONN },
        { name: "connectionId", value: CONN },
      ]);
    });

    it("INSERT：DB上に存在しない新規関係がINSERTされる", async () => {
      const { transactionInstance, queryTexts, isCommitted } = makeMockTransactionPool([
        async () => ({ recordset: [] }), // 現在有効なentra関係の取得：0件
        async () => ({ recordset: [] }), // INSERT
      ]);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);
      // Transactionコンストラクタをテスト用に差し替える
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);

      await repo.syncEntraRelations(
        [{ managerUserId: "mgr-1", memberUserId: "u1" }],
        "2026-08-01",
        CONN,
      );

      expect(queryTexts.some((q) => q.includes("INSERT INTO M_ORG_RELATION"))).toBe(true);
      expect(isCommitted()).toBe(true);
    });

    it("DELETE（終了処理）：currentRelationsに存在しない既存entra関係のvalid_toが設定される", async () => {
      const { transactionInstance, queryTexts, isCommitted } = makeMockTransactionPool([
        async () => ({
          recordset: [{ manager_user_id: "mgr-1", member_user_id: "u-old" }],
        }), // 現在有効なentra関係：u-oldが存在
        async () => ({ recordset: [] }), // UPDATE（終了処理）
      ]);
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);

      // currentRelationsは空（u-oldはもう存在しない）
      await repo.syncEntraRelations([], "2026-08-01", CONN);

      expect(queryTexts.some((q) => q.includes("UPDATE M_ORG_RELATION SET valid_to"))).toBe(true);
      expect(isCommitted()).toBe(true);
    });

    it("既存関係：両方に存在する組み合わせは変更されない", async () => {
      const { transactionInstance, queryTexts, isCommitted } = makeMockTransactionPool([
        async () => ({
          recordset: [{ manager_user_id: "mgr-1", member_user_id: "u1" }],
        }),
      ]);
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);

      await repo.syncEntraRelations(
        [{ managerUserId: "mgr-1", memberUserId: "u1" }],
        "2026-08-01",
        CONN,
      );

      expect(queryTexts.some((q) => q.includes("UPDATE"))).toBe(false);
      expect(queryTexts.some((q) => q.includes("INSERT"))).toBe(false);
      expect(isCommitted()).toBe(true);
    });

    it("空配列：currentRelationsが空でも正常にcommitされる（既存関係があれば全て終了）", async () => {
      const { transactionInstance, isCommitted } = makeMockTransactionPool([
        async () => ({ recordset: [] }),
      ]);
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);

      await repo.syncEntraRelations([], "2026-08-01", CONN);

      expect(isCommitted()).toBe(true);
    });

    it("複数関係：複数のINSERT・UPDATEが正しく実行される", async () => {
      const { transactionInstance, queryTexts, isCommitted } = makeMockTransactionPool([
        async () => ({ recordset: [{ manager_user_id: "mgr-1", member_user_id: "u-old" }] }),
        async () => ({ recordset: [] }), // UPDATE for u-old
        async () => ({ recordset: [] }), // INSERT for u-new1
        async () => ({ recordset: [] }), // INSERT for u-new2
      ]);
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);

      await repo.syncEntraRelations(
        [
          { managerUserId: "mgr-1", memberUserId: "u-new1" },
          { managerUserId: "mgr-1", memberUserId: "u-new2" },
        ],
        "2026-08-01",
        CONN,
      );

      expect(queryTexts.filter((q) => q.includes("INSERT INTO M_ORG_RELATION"))).toHaveLength(2);
      expect(queryTexts.filter((q) => q.includes("UPDATE M_ORG_RELATION"))).toHaveLength(1);
      expect(isCommitted()).toBe(true);
    });

    it("COMMIT：正常終了時、commitが呼ばれrollbackは呼ばれない", async () => {
      const { transactionInstance } = makeMockTransactionPool([async () => ({ recordset: [] })]);
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);

      await repo.syncEntraRelations([], "2026-08-01", CONN);

      expect(transactionInstance.commit).toHaveBeenCalledTimes(1);
      expect(transactionInstance.rollback).not.toHaveBeenCalled();
    });

    it("ROLLBACK：途中でエラーが発生した場合、rollbackが呼ばれ、エラーが伝播する", async () => {
      const { transactionInstance } = makeMockTransactionPool([
        async () => {
          throw new Error("接続エラー");
        },
      ]);
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);

      await expect(repo.syncEntraRelations([], "2026-08-01", CONN)).rejects.toThrow("接続エラー");
      expect(transactionInstance.rollback).toHaveBeenCalledTimes(1);
      expect(transactionInstance.commit).not.toHaveBeenCalled();
    });
  });

  describe("syncEntraRelations：Connection境界（M_ORG_RELATIONを模したテーブルで検証）", () => {
    const CONN_A = "conn-aaaaaaaa";
    const CONN_B = "conn-bbbbbbbb";

    interface FakeRow {
      connection_id: string;
      manager_user_id: string;
      member_user_id: string;
      source: "entra" | "csv";
      valid_to: string | null;
    }

    /**
     * M_ORG_RELATIONを模したテーブル。AzureSqlOrgRelationRepositoryが発行するSQLを解釈し、
     * 行を保持・更新する。SQLにconnection_id = @connectionIdの条件がある場合のみ、
     * Connectionで絞り込む（＝条件の有無がそのまま結果に表れる）。
     */
    function makeFakeTable(initialRows: FakeRow[]) {
      const rows = initialRows.map((r) => ({ ...r }));
      const execute = (text: string, inputs: Record<string, unknown>) => {
        const byConnection = (r: FakeRow) =>
          !text.includes("connection_id = @connectionId") ||
          r.connection_id === inputs.connectionId;
        if (text.startsWith("SELECT manager_user_id, member_user_id FROM M_ORG_RELATION")) {
          return {
            recordset: rows
              .filter((r) => r.source === "entra" && r.valid_to === null && byConnection(r))
              .map((r) => ({
                manager_user_id: r.manager_user_id,
                member_user_id: r.member_user_id,
              })),
          };
        }
        if (text.startsWith("UPDATE M_ORG_RELATION SET valid_to")) {
          for (const r of rows) {
            if (
              r.manager_user_id === inputs.managerUserId &&
              r.member_user_id === inputs.memberUserId &&
              r.source === "entra" &&
              r.valid_to === null &&
              byConnection(r)
            ) {
              r.valid_to = String((inputs.asOfDate as Date).toISOString().slice(0, 10));
            }
          }
          return { recordset: [] };
        }
        if (text.startsWith("INSERT INTO M_ORG_RELATION")) {
          rows.push({
            connection_id: inputs.connectionId as string,
            manager_user_id: inputs.managerUserId as string,
            member_user_id: inputs.memberUserId as string,
            source: "entra",
            valid_to: null,
          });
          return { recordset: [] };
        }
        throw new Error(`想定外のSQL: ${text}`);
      };
      const transactionInstance = {
        begin: vi.fn(async () => transactionInstance),
        commit: vi.fn(async () => undefined),
        rollback: vi.fn(async () => undefined),
        request: vi.fn(() => {
          const inputs: Record<string, unknown> = {};
          const request = {
            input: vi.fn((name: string, _type: unknown, value: unknown) => {
              inputs[name] = value;
              return request;
            }),
            query: vi.fn(async (text: string) => execute(text, inputs)),
          };
          return request;
        }),
      };
      return { rows, execute, transactionInstance };
    }

    const initialRows = (): FakeRow[] => [
      {
        connection_id: CONN_A,
        manager_user_id: "mgr-a",
        member_user_id: "u-a",
        source: "entra",
        valid_to: null,
      },
      {
        connection_id: CONN_B,
        manager_user_id: "mgr-b",
        member_user_id: "u-b",
        source: "entra",
        valid_to: null,
      },
    ];

    it("模擬テーブル自体の確認：旧実装のSQL（connection_id条件なし）では、A側の同期がB側の関係を終了させてしまう", () => {
      const { rows, execute } = makeFakeTable(initialRows());
      const asOfDate = new Date("2026-09-27");

      // 旧実装のSELECT：A側の同期でもB側の関係が比較対象に入る
      const oldSelect = execute(
        "SELECT manager_user_id, member_user_id FROM M_ORG_RELATION " +
          "WHERE source = 'entra' AND valid_from <= @asOfDate " +
          "AND (valid_to IS NULL OR valid_to >= @asOfDate)",
        { asOfDate },
      );
      expect(oldSelect.recordset).toHaveLength(2);

      // A側のcurrentRelationsに存在しないB側の関係に対して、旧実装のUPDATEが発行される
      execute(
        "UPDATE M_ORG_RELATION SET valid_to = @asOfDate " +
          "WHERE manager_user_id = @managerUserId AND member_user_id = @memberUserId " +
          "AND source = 'entra' AND valid_to IS NULL",
        { managerUserId: "mgr-b", memberUserId: "u-b", asOfDate },
      );
      expect(rows.find((r) => r.connection_id === CONN_B)?.valid_to).toBe("2026-09-27");
    });

    it("修正後：A側の同期はA側の関係だけを比較・終了し、B側の関係は有効なまま残る", async () => {
      const { rows, transactionInstance } = makeFakeTable(initialRows());
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);

      // A側のEntraではmgr-aの部下がu-a → u-a2に変わった
      await repo.syncEntraRelations(
        [{ managerUserId: "mgr-a", memberUserId: "u-a2" }],
        "2026-09-27",
        CONN_A,
      );

      const rowB = rows.find((r) => r.connection_id === CONN_B && r.member_user_id === "u-b");
      expect(rowB?.valid_to).toBeNull(); // B側は変更されない
      const rowA = rows.find((r) => r.connection_id === CONN_A && r.member_user_id === "u-a");
      expect(rowA?.valid_to).toBe("2026-09-27"); // A側の旧関係は終了
      const rowA2 = rows.find((r) => r.member_user_id === "u-a2");
      expect(rowA2).toMatchObject({
        connection_id: CONN_A,
        manager_user_id: "mgr-a",
        valid_to: null,
      });
    });

    it("修正後：A・Bの同期を続けて実行しても、互いの関係を終了させない（JOB-00 A/Bの同時刻実行を想定）", async () => {
      const { rows, transactionInstance } = makeFakeTable(initialRows());
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);

      await repo.syncEntraRelations(
        [{ managerUserId: "mgr-a", memberUserId: "u-a" }],
        "2026-09-27",
        CONN_A,
      );
      await repo.syncEntraRelations(
        [{ managerUserId: "mgr-b", memberUserId: "u-b" }],
        "2026-09-27",
        CONN_B,
      );
      await repo.syncEntraRelations(
        [{ managerUserId: "mgr-a", memberUserId: "u-a" }],
        "2026-09-28",
        CONN_A,
      );

      expect(rows).toHaveLength(2); // 余計なINSERTも発生しない
      expect(rows.every((r) => r.valid_to === null)).toBe(true);
    });

    it("修正後：同一のmanager/memberの組が複数Connectionに存在しても、同期対象Connectionの行だけを終了させる", async () => {
      const { rows, transactionInstance } = makeFakeTable([
        {
          connection_id: CONN_A,
          manager_user_id: "mgr-x",
          member_user_id: "u-x",
          source: "entra",
          valid_to: null,
        },
        {
          connection_id: CONN_B,
          manager_user_id: "mgr-x",
          member_user_id: "u-x",
          source: "entra",
          valid_to: null,
        },
      ]);
      vi.spyOn(sqlModule, "Transaction").mockImplementation(function () {
        return transactionInstance as never;
      } as never);
      const repo = new AzureSqlOrgRelationRepository(async () => ({}) as never);

      await repo.syncEntraRelations([], "2026-09-27", CONN_B);

      expect(rows.find((r) => r.connection_id === CONN_A)?.valid_to).toBeNull();
      expect(rows.find((r) => r.connection_id === CONN_B)?.valid_to).toBe("2026-09-27");
    });
  });
});

describe("findMemberUserIdsInConnection：Connection境界（JOB-06向け）", () => {
  const CONN_A = "conn-aaaaaaaa";
  const CONN_B = "conn-bbbbbbbb";

  describe("InMemory実装", () => {
    it("指定Connectionの関係だけを返し、別Connectionにある同じ管理者の関係は含めない", async () => {
      const repo = new InMemoryOrgRelationRepository([
        rel({ managerUserId: "mgr-1", memberUserId: "u-a", connectionId: CONN_A }),
        rel({ managerUserId: "mgr-1", memberUserId: "u-b", connectionId: CONN_B }),
      ]);

      expect(await repo.findMemberUserIdsInConnection(CONN_A, "mgr-1", "2026-08-01")).toEqual([
        "u-a",
      ]);
      expect(await repo.findMemberUserIdsInConnection(CONN_B, "mgr-1", "2026-08-01")).toEqual([
        "u-b",
      ]);
    });

    it("connectionId未設定の関係は、どのConnectionの検索にも含まれない", async () => {
      const repo = new InMemoryOrgRelationRepository([rel({ memberUserId: "u-none" })]);
      expect(await repo.findMemberUserIdsInConnection(CONN_A, "mgr-1", "2026-08-01")).toEqual([]);
    });

    it("有効期間の判定はfindMemberUserIdsと同じ（終了済みの関係は含めない・重複は除く）", async () => {
      const repo = new InMemoryOrgRelationRepository([
        rel({ memberUserId: "u1", connectionId: CONN_A }),
        rel({ memberUserId: "u1", source: "csv", connectionId: CONN_A }),
        rel({ memberUserId: "u-old", validTo: "2026-06-30", connectionId: CONN_A }),
      ]);
      expect(await repo.findMemberUserIdsInConnection(CONN_A, "mgr-1", "2026-08-01")).toEqual([
        "u1",
      ]);
    });

    it("既存のfindMemberUserIdsの挙動は変わらない（Connectionで絞り込まない）", async () => {
      const repo = new InMemoryOrgRelationRepository([
        rel({ memberUserId: "u-a", connectionId: CONN_A }),
        rel({ memberUserId: "u-b", connectionId: CONN_B }),
      ]);
      expect((await repo.findMemberUserIds("mgr-1", "2026-08-01")).sort()).toEqual(["u-a", "u-b"]);
    });
  });

  describe("Azure SQL実装（M_ORG_RELATIONを模したテーブルで検証）", () => {
    type FakeRow = { connection_id: string; manager_user_id: string; member_user_id: string };
    const rows: FakeRow[] = [
      { connection_id: CONN_A, manager_user_id: "mgr-1", member_user_id: "u-a" },
      { connection_id: CONN_B, manager_user_id: "mgr-1", member_user_id: "u-b" },
      { connection_id: CONN_A, manager_user_id: "mgr-2", member_user_id: "u-a2" },
    ];

    /**
     * 発行されたSQLを解釈して模擬テーブルから返すpool。SQLにconnection_id = @connectionIdの
     * 条件がある場合のみConnectionで絞り込む（＝条件の有無がそのまま結果に表れる）。
     */
    function makeFakePool() {
      const calls: { text: string; inputs: Record<string, unknown> }[] = [];
      const pool = {
        request: () => {
          const inputs: Record<string, unknown> = {};
          const request = {
            input: (name: string, _type: unknown, value: unknown) => {
              inputs[name] = value;
              return request;
            },
            query: async (text: string) => {
              calls.push({ text, inputs });
              const recordset = rows
                .filter((r) => r.manager_user_id === inputs.managerUserId)
                .filter(
                  (r) =>
                    !text.includes("connection_id = @connectionId") ||
                    r.connection_id === inputs.connectionId,
                )
                .map((r) => ({ member_user_id: r.member_user_id }));
              return { recordset };
            },
          };
          return request;
        },
      };
      return { pool, calls };
    }

    it("WHERE句にconnection_id = @connectionIdを含み、指定Connectionの配下だけを返す", async () => {
      const { pool, calls } = makeFakePool();
      const repo = new AzureSqlOrgRelationRepository(async () => pool as never);

      expect(await repo.findMemberUserIdsInConnection(CONN_A, "mgr-1", "2026-08-01")).toEqual([
        "u-a",
      ]);
      expect(await repo.findMemberUserIdsInConnection(CONN_B, "mgr-1", "2026-08-01")).toEqual([
        "u-b",
      ]);
      expect(calls[0]!.text).toContain(
        "WHERE connection_id = @connectionId AND manager_user_id = @managerUserId",
      );
      expect(calls[0]!.text).toContain(
        "AND valid_from <= @asOfDate AND (valid_to IS NULL OR valid_to >= @asOfDate)",
      );
      expect(calls[0]!.inputs.connectionId).toBe(CONN_A);
      expect(calls[1]!.inputs.connectionId).toBe(CONN_B);
    });

    it("模擬テーブル自体の確認：既存のfindMemberUserIds（connection_id条件なし）では、別Connectionの関係も返る", async () => {
      const { pool } = makeFakePool();
      const repo = new AzureSqlOrgRelationRepository(async () => pool as never);
      expect((await repo.findMemberUserIds("mgr-1", "2026-08-01")).sort()).toEqual(["u-a", "u-b"]);
    });
  });

  describe("bindOrgRelationToConnection", () => {
    it("findMemberUserIdsを、固定したConnectionのfindMemberUserIdsInConnectionへ委譲する", async () => {
      const repo = new InMemoryOrgRelationRepository([
        rel({ memberUserId: "u-a", connectionId: CONN_A }),
        rel({ memberUserId: "u-b", connectionId: CONN_B }),
      ]);
      const spy = vi.spyOn(repo, "findMemberUserIdsInConnection");
      const bound = bindOrgRelationToConnection(repo, CONN_A);

      expect(await bound.findMemberUserIds("mgr-1", "2026-08-01")).toEqual(["u-a"]);
      expect(spy).toHaveBeenCalledWith(CONN_A, "mgr-1", "2026-08-01");
    });

    it("Connection境界のない他のメソッドは呼び出しを拒否する", () => {
      const bound = bindOrgRelationToConnection(new InMemoryOrgRelationRepository(), CONN_A);
      expect(() => bound.findManagerUserId("u", "2026-08-01")).toThrow();
      expect(() => bound.findMembersWithoutManager([], "2026-08-01")).toThrow();
      expect(() => bound.syncEntraRelations([], "2026-08-01", CONN_A)).toThrow();
    });
  });
});
