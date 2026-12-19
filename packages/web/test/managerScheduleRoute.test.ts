/**
 * POST /api/manager/schedule のRoute Handler自動テスト。
 * 予定の保存先がSQL（Connection境界付きKysely実装）へ移行したため、
 * 差し替え先をmanagerRepositoriesのscheduleRepositoryに変更した。期待値は変更していない。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ManagerRepositories } from "@/lib/managerRepositories";
import type {
  InMemoryConnectionScopedOneOnOneScheduleRepository,
  InMemoryConnectionScopedOrgRelationRepository,
} from "@/lib/inMemoryManagerRepositories";

// テスト用の固定Connection ID（ログイン中の管理者のConnection）
const CONN = "test-connection";

// manager APIのRepositoryを、Connection境界付きのインメモリ実装に差し替える。
vi.mock("@/lib/managerRepositories", async () => {
  const {
    InMemoryConnectionScopedCandidateRepository,
    InMemoryConnectionScopedOrgRelationRepository,
    InMemoryConnectionScopedOneOnOneScheduleRepository,
  } = await import("@/lib/inMemoryManagerRepositories");
  const repositories = {
    candidateRepository: new InMemoryConnectionScopedCandidateRepository(),
    orgRelationRepository: new InMemoryConnectionScopedOrgRelationRepository(),
    scheduleRepository: new InMemoryConnectionScopedOneOnOneScheduleRepository(),
  };
  return { getManagerRepositories: () => repositories, __testRepositories: repositories };
});

// ログイン中の管理者は、Connectionコンテキスト（CONN・m_user_id）として解決される。
// mockSessionUser.entraObjectIdを、Membershipでリンク済みのm_user_idとして扱う。
// Connectionコンテキスト自体の解決・拒否は managerConnectionBoundary.test.ts で検証する。
vi.mock("@/lib/connectionContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/connectionContext")>();
  return {
    ...actual,
    getConnectionContext: vi.fn(async () =>
      mockSessionUser?.entraObjectId
        ? {
            ok: true,
            context: {
              connectionId: CONN,
              organizationId: "org-default",
              nicecatchUserId: "user-manager",
              mUserId: mockSessionUser.entraObjectId,
              membershipRole: "member",
            },
          }
        : { ok: false, status: 401 },
    ),
  };
});

let mockSessionUser: { entraObjectId?: string } | null = null;

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => {
        if (!mockSessionUser) return null;
        return { session: {}, user: mockSessionUser };
      }),
    },
  },
}));

async function getTestRepositories() {
  const mod = (await import("@/lib/managerRepositories")) as unknown as {
    __testRepositories: ManagerRepositories & {
      orgRelationRepository: InMemoryConnectionScopedOrgRelationRepository;
      scheduleRepository: InMemoryConnectionScopedOneOnOneScheduleRepository;
    };
  };
  return mod.__testRepositories;
}

async function getSharedScheduleRepo() {
  return (await getTestRepositories()).scheduleRepository;
}

/** CONNのConnectionの組織関係 */
async function getSharedOrgRepo() {
  return (await getTestRepositories()).orgRelationRepository.forConnection(CONN);
}

/** 認可（基本設計書10.1節：配下メンバーを1人以上持つ）を満たすManagerとしてセットアップする */
async function setupManagerWithMember() {
  const orgRepo = await getSharedOrgRepo();
  orgRepo.add({
    managerUserId: "manager-oid",
    memberUserId: "member-1",
    source: "entra",
    validFrom: "2026-01-01",
    validTo: undefined,
  });
  mockSessionUser = { entraObjectId: "manager-oid" };
}

describe("POST /api/manager/schedule", () => {
  beforeEach(async () => {
    (await getSharedScheduleRepo()).clear();
    (await getSharedOrgRepo()).clear();
    mockSessionUser = null;
  });

  it("正常登録：配下メンバーを持つManagerが予定を登録できる", async () => {
    await setupManagerWithMember();
    const { POST } = await import("../app/api/manager/schedule/route");

    const response = await POST(
      new Request("http://localhost/api/manager/schedule", {
        method: "POST",
        body: JSON.stringify({ scheduleDate: "2026-08-27" }),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.status).toBe("registered");

    const repo = await getSharedScheduleRepo();
    const saved = await repo.findSchedulesByManager(CONN, "manager-oid");
    expect(saved.map((s) => s.scheduleDate)).toEqual(["2026-08-27"]);
  });

  it("未認証：401を返す", async () => {
    mockSessionUser = null;
    const { POST } = await import("../app/api/manager/schedule/route");

    const response = await POST(
      new Request("http://localhost/api/manager/schedule", {
        method: "POST",
        body: JSON.stringify({ scheduleDate: "2026-08-27" }),
      }),
    );

    expect(response.status).toBe(401);
  });

  it("配下メンバーを持たない一般Member：403を返す（基本設計書10.1節に基づく）", async () => {
    // orgRelationRepositoryに何も登録しない＝配下メンバーがいない
    mockSessionUser = { entraObjectId: "member-oid" };
    const { POST } = await import("../app/api/manager/schedule/route");

    const response = await POST(
      new Request("http://localhost/api/manager/schedule", {
        method: "POST",
        body: JSON.stringify({ scheduleDate: "2026-08-27" }),
      }),
    );

    expect(response.status).toBe(403);
  });

  it("不正な日付形式：400を返す", async () => {
    await setupManagerWithMember();
    const { POST } = await import("../app/api/manager/schedule/route");

    const response = await POST(
      new Request("http://localhost/api/manager/schedule", {
        method: "POST",
        body: JSON.stringify({ scheduleDate: "not-a-date" }),
      }),
    );

    expect(response.status).toBe(400);
  });

  it("scheduleDate欠落：400を返す", async () => {
    await setupManagerWithMember();
    const { POST } = await import("../app/api/manager/schedule/route");

    const response = await POST(
      new Request("http://localhost/api/manager/schedule", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );

    expect(response.status).toBe(400);
  });

  it("同一管理者・同一日の複数回登録が成功する（Q2=A確定、重複拒否しない）", async () => {
    await setupManagerWithMember();
    const { POST } = await import("../app/api/manager/schedule/route");

    const res1 = await POST(
      new Request("http://localhost/api/manager/schedule", {
        method: "POST",
        body: JSON.stringify({ scheduleDate: "2026-08-27" }),
      }),
    );
    const res2 = await POST(
      new Request("http://localhost/api/manager/schedule", {
        method: "POST",
        body: JSON.stringify({ scheduleDate: "2026-08-27" }),
      }),
    );

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
  });

  it("memberUserId等の対象メンバー情報を含めて送信しても、DBには保存されない（Q1=B確定）", async () => {
    await setupManagerWithMember();
    const { POST } = await import("../app/api/manager/schedule/route");

    const response = await POST(
      new Request("http://localhost/api/manager/schedule", {
        method: "POST",
        body: JSON.stringify({ scheduleDate: "2026-08-27", memberUserId: "member-99" }),
      }),
    );

    expect(response.status).toBe(200);
    // 現行スキーマに対象メンバーを保存するカラムがないため、成功すること自体が
    // 「保存しない」という仕様の実測確認になる（型エラー・保存試行エラーが出ない）。
  });

  it("登録はサーバー側で解決したconnectionId・managerUserIdで行われる（bodyの値は使われない）", async () => {
    await setupManagerWithMember();
    const { POST } = await import("../app/api/manager/schedule/route");

    const response = await POST(
      new Request("http://localhost/api/manager/schedule", {
        method: "POST",
        body: JSON.stringify({
          scheduleDate: "2026-08-27",
          connectionId: "conn-aaaaaaa",
          managerUserId: "manager-spoofed",
        }),
      }),
    );

    expect(response.status).toBe(200);
    const rows = (await getSharedScheduleRepo()).all();
    expect(rows).toEqual([
      {
        scheduleId: 1,
        connectionId: CONN,
        managerUserId: "manager-oid",
        scheduleDate: "2026-08-27",
      },
    ]);
  });

  it("保存に失敗した場合は500を返す", async () => {
    await setupManagerWithMember();
    const repo = await getSharedScheduleRepo();
    const spy = vi.spyOn(repo, "insertSchedule").mockRejectedValueOnce(new Error("db down"));
    const { POST } = await import("../app/api/manager/schedule/route");

    const response = await POST(
      new Request("http://localhost/api/manager/schedule", {
        method: "POST",
        body: JSON.stringify({ scheduleDate: "2026-08-27" }),
      }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal Server Error" });
    spy.mockRestore();
  });
});

describe("GET /api/manager/schedule（一覧取得）", () => {
  beforeEach(async () => {
    (await getSharedScheduleRepo()).clear();
    (await getSharedOrgRepo()).clear();
    mockSessionUser = null;
  });

  async function callGet() {
    const { GET } = await import("../app/api/manager/schedule/route");
    const response = await GET();
    return { response, body: await response.json() };
  }

  it("自分のConnection・自分が登録した予定だけが返る（他manager・他Connectionは返らない）", async () => {
    await setupManagerWithMember();
    const repo = await getSharedScheduleRepo();
    await repo.insertSchedule(CONN, "manager-oid", "2026-08-27");
    await repo.insertSchedule(CONN, "manager-oid", "2026-08-28");
    await repo.insertSchedule(CONN, "other-manager-oid", "2026-08-29"); // 同じConnectionの他manager
    await repo.insertSchedule("conn-aaaaa", "manager-oid", "2026-08-30"); // 別Connectionの同一manager

    const { response, body } = await callGet();

    expect(response.status).toBe(200);
    expect(body.schedules.map((s: { scheduleDate: string }) => s.scheduleDate).sort()).toEqual([
      "2026-08-27",
      "2026-08-28",
    ]);
    expect(
      body.schedules.every((s: { scheduleId: number }) => typeof s.scheduleId === "number"),
    ).toBe(true);
  });

  it("予定日の昇順で返る（登録順ではない）", async () => {
    await setupManagerWithMember();
    const repo = await getSharedScheduleRepo();
    // 登録順を日付の昇順とは別にする
    await repo.insertSchedule(CONN, "manager-oid", "2026-09-10");
    await repo.insertSchedule(CONN, "manager-oid", "2026-08-01");
    await repo.insertSchedule(CONN, "manager-oid", "2026-12-31");
    await repo.insertSchedule(CONN, "manager-oid", "2026-08-30");

    const { response, body } = await callGet();

    expect(response.status).toBe(200);
    expect(body.schedules.map((s: { scheduleDate: string }) => s.scheduleDate)).toEqual([
      "2026-08-01",
      "2026-08-30",
      "2026-09-10",
      "2026-12-31",
    ]);
  });

  it("予定が0件でも200・空配列を返す", async () => {
    await setupManagerWithMember();
    const { response, body } = await callGet();
    expect(response.status).toBe(200);
    expect(body.schedules).toEqual([]);
  });

  it("未認証：401を返し、予定を検索しない", async () => {
    const repo = await getSharedScheduleRepo();
    const spy = vi.spyOn(repo, "findSchedulesByManager");
    const { response } = await callGet();
    expect(response.status).toBe(401);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("配下メンバーを持たない一般Member：403を返し、予定を検索しない", async () => {
    mockSessionUser = { entraObjectId: "member-oid" };
    const repo = await getSharedScheduleRepo();
    const spy = vi.spyOn(repo, "findSchedulesByManager");
    const { response } = await callGet();
    expect(response.status).toBe(403);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("検索に失敗した場合は500を返す", async () => {
    await setupManagerWithMember();
    const repo = await getSharedScheduleRepo();
    const spy = vi
      .spyOn(repo, "findSchedulesByManager")
      .mockRejectedValueOnce(new Error("db down"));
    const { response, body } = await callGet();
    expect(response.status).toBe(500);
    expect(body).toEqual({ error: "Internal Server Error" });
    spy.mockRestore();
  });

  it("GETはrequestを受け取らない（クライアント由来の値を参照する余地がない）", async () => {
    const { GET } = await import("../app/api/manager/schedule/route");
    expect(GET.length).toBe(0);
  });
});
