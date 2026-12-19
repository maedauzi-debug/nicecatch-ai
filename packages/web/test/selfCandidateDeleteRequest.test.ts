/**
 * 本人による削除申請API（FR-604）のテスト。
 *
 * 【モックの方針】selfCandidateOperations.test.tsと同じ形にそろえる。
 * Repositoryはインメモリ実装へ差し替え、Connectionコンテキストはサーバー側で解決済みの
 * 値として与える（Connectionコンテキスト自体の解決・拒否は connectionContext.test.ts で
 * 検証済みのため再検証しない）。
 *
 * 【物理削除が起きないことの検証方法】インメモリ実装から候補が消えていないこと
 * （findById が引き続きレコードを返すこと）で確認する。実際の物理削除はJOB-08の
 * 経路②（functions側 job08DeletedReasonRetention.test.ts）が担当する。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { InMemoryConnectionScopedCandidateRepository } from "@/lib/inMemoryManagerRepositories";

const CONN = "test-connection";
const OTHER_CONN = "other-connection";
const SELF_OID = "self-oid";

interface TestCandidateSeed {
  connectionId: string;
  teamId: string;
  channelId: string;
  messageId: string;
  signalType: "reaction" | "mention";
  actorUserId: string;
  actorDisplayName: string;
  counterpartUserIds: string[];
  messageDate: string;
  rawReactionTypes: string[];
  sourceText: string;
  hasKeyword: boolean;
  hasPositiveReaction: boolean;
  hasThreadReply: boolean;
  gratitudeAspects: never[];
  contributionType: "gratitude";
}

interface TestCandidateEnrichment {
  actionDetail: string;
  summary: string;
  evidenceText: string;
  categories: string[];
  knowledgeCandidate: boolean;
  suggestedQuestions: string[];
}

vi.mock("@/lib/selfRepositories", async () => {
  const { InMemoryConnectionScopedCandidateRepository } =
    await import("@/lib/inMemoryManagerRepositories");
  const repositories = {
    candidateRepository: new InMemoryConnectionScopedCandidateRepository(),
  };
  return { getSelfRepositories: () => repositories, __testRepositories: repositories };
});

let mockSelfOid: string | null = SELF_OID;

vi.mock("@/lib/connectionContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/connectionContext")>();
  return {
    ...actual,
    getConnectionContext: vi.fn(async () =>
      mockSelfOid
        ? {
            ok: true,
            context: {
              connectionId: CONN,
              organizationId: "org-default",
              nicecatchUserId: "user-self",
              mUserId: mockSelfOid,
              externalTenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              membershipRole: "member",
            },
          }
        : { ok: false, status: 401 },
    ),
  };
});

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));

async function getRepo() {
  const mod = (await import("@/lib/selfRepositories")) as unknown as {
    __testRepositories: { candidateRepository: InMemoryConnectionScopedCandidateRepository };
  };
  return mod.__testRepositories.candidateRepository;
}

async function getStore() {
  return (await getRepo()).store;
}

function makeSeed(overrides: Partial<TestCandidateSeed> = {}): TestCandidateSeed {
  return {
    connectionId: CONN,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorUserId: SELF_OID,
    actorDisplayName: "検証 本人",
    counterpartUserIds: [],
    messageDate: "2026-08-01T09:00:00Z",
    rawReactionTypes: ["👍"],
    sourceText: "ありがとうございます",
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude" as const,
    ...overrides,
  };
}

const enrichment: TestCandidateEnrichment = {
  actionDetail: "テスト用の行動内容",
  summary: "テスト用の要約",
  evidenceText: "テスト用の根拠抜粋",
  categories: ["問題解決"],
  knowledgeCandidate: false,
  suggestedQuestions: [],
};

async function createCandidate(
  overrides: Partial<TestCandidateSeed> = {},
  connectionId = CONN,
): Promise<number> {
  const store = await getStore();
  const { candidateId } = await store.insertSeed(
    makeSeed({ ...overrides, connectionId }),
    enrichment,
    "2026-08-02T00:00:00Z",
    "2026-08-05T00:00:00Z",
    connectionId,
  );
  return candidateId;
}

function post(id: number | string, body?: unknown): [Request, { params: Promise<{ id: string }> }] {
  const init: RequestInit = { method: "POST" };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  return [new Request("http://localhost", init), { params: Promise.resolve({ id: String(id) }) }];
}

async function callDeleteRequest(id: number | string, body?: unknown) {
  const { POST } = await import("../app/api/self/candidates/[id]/delete-request/route");
  return POST(...post(id, body));
}

beforeEach(async () => {
  (await getStore()).clear();
  mockSelfOid = SELF_OID;
});

describe("POST /api/self/candidates/[id]/delete-request（FR-604）", () => {
  it("正常系：本人が自分の候補を申請でき、deleted_at と deleted_reason='self_request' が入る", async () => {
    const candidateId = await createCandidate();

    const response = await callDeleteRequest(candidateId);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "deletion_requested" });

    const record = await (await getRepo()).findById(CONN, candidateId);
    expect(record?.deletedAt).toBeDefined();
    expect(record?.deletedReason).toBe("self_request");
  });

  it("物理削除は発生しない（レコードはDB上に残る）", async () => {
    const candidateId = await createCandidate();

    await callDeleteRequest(candidateId);

    // 物理削除されていれば findById は undefined を返す。
    expect(await (await getRepo()).findById(CONN, candidateId)).toBeDefined();
    expect((await (await getStore()).findAll()).some((r) => r.candidateId === candidateId)).toBe(
      true,
    );
  });

  it("statusは変更しない（JOB-07の論理削除と同じ方針）", async () => {
    const candidateId = await createCandidate();
    await (await getRepo()).updateStatus(CONN, candidateId, "adopted");

    await callDeleteRequest(candidateId);

    expect((await (await getRepo()).findById(CONN, candidateId))?.status).toBe("adopted");
  });

  it("他人が対象者の候補：404（deleted_atも設定されない）", async () => {
    const candidateId = await createCandidate({ actorUserId: "other-oid", messageId: "msg-other" });

    const response = await callDeleteRequest(candidateId);

    expect(response.status).toBe(404);
    expect((await (await getRepo()).findById(CONN, candidateId))?.deletedAt).toBeUndefined();
  });

  it("別Connectionの候補：404（actorが一致していても操作できない）", async () => {
    const candidateId = await createCandidate({ messageId: "msg-other-conn" }, OTHER_CONN);

    const response = await callDeleteRequest(candidateId);

    expect(response.status).toBe(404);
    expect((await (await getRepo()).findById(OTHER_CONN, candidateId))?.deletedAt).toBeUndefined();
  });

  it("既に申請済みの候補：404（再申請で deleted_at が上書きされない＝期限が延びない）", async () => {
    const candidateId = await createCandidate();
    await callDeleteRequest(candidateId);
    const first = (await (await getRepo()).findById(CONN, candidateId))?.deletedAt;

    const response = await callDeleteRequest(candidateId);

    expect(response.status).toBe(404);
    const after = await (await getRepo()).findById(CONN, candidateId);
    expect(after?.deletedAt).toBe(first);
    expect(after?.deletedReason).toBe("self_request");
  });

  it("deleted_reason をクライアントから指定しても無視され、self_request が入る", async () => {
    const candidateId = await createCandidate();

    const response = await callDeleteRequest(candidateId, { deletedReason: "terminated_user" });

    expect(response.status).toBe(200);
    expect((await (await getRepo()).findById(CONN, candidateId))?.deletedReason).toBe(
      "self_request",
    );
  });

  it("deleted_at をクライアントから指定しても無視され、サーバー時刻が入る", async () => {
    const candidateId = await createCandidate();
    const bogus = "1999-01-01T00:00:00.000Z";

    await callDeleteRequest(candidateId, { deletedAt: bogus, deleted_at: bogus });

    const record = await (await getRepo()).findById(CONN, candidateId);
    expect(record?.deletedAt).not.toBe(bogus);
    // サーバー時刻なので、テスト実行時刻の近傍になる。
    expect(new Date(record!.deletedAt!).getTime()).toBeGreaterThan(
      new Date("2026-01-01T00:00:00Z").getTime(),
    );
  });

  it("deleted_at を NULL へ戻す経路がAPIに存在しない（bodyでの指定も効かない）", async () => {
    const candidateId = await createCandidate();
    await callDeleteRequest(candidateId);

    // 復活を狙ってnullを送っても、既に申請済みのため404で拒否され、値も変わらない。
    const response = await callDeleteRequest(candidateId, { deletedAt: null, deleted_at: null });

    expect(response.status).toBe(404);
    expect((await (await getRepo()).findById(CONN, candidateId))?.deletedAt).toBeDefined();
  });

  it("存在しない候補ID：404", async () => {
    await createCandidate();
    expect((await callDeleteRequest("999999")).status).toBe(404);
  });

  it("未認証：401", async () => {
    const candidateId = await createCandidate();
    mockSelfOid = null;
    expect((await callDeleteRequest(candidateId)).status).toBe(401);
  });

  it("整数でない候補ID：400", async () => {
    expect((await callDeleteRequest("abc")).status).toBe(400);
  });
});

describe("FR-604：申請できる状態（基本設計書2.2節「いずれの状態からも」）", () => {
  const ALL_STATUSES = [
    "pending_self_review",
    "visible_to_manager",
    "adopted",
    "hidden_by_self",
    "hidden_by_manager",
  ] as const;

  for (const status of ALL_STATUSES) {
    it(`status=${status} から申請できる`, async () => {
      const candidateId = await createCandidate({ messageId: `msg-${status}` });
      if (status === "hidden_by_manager") {
        await (await getRepo()).hideByManager(CONN, candidateId, "誤検出", "理由メモ");
      } else if (status !== "pending_self_review") {
        await (await getRepo()).updateStatus(CONN, candidateId, status);
      }

      const response = await callDeleteRequest(candidateId);

      expect(response.status).toBe(200);
      const record = await (await getRepo()).findById(CONN, candidateId);
      expect(record?.deletedReason).toBe("self_request");
      // 管理者が入力した非表示理由は、削除申請では書き換えない。
      if (status === "hidden_by_manager") {
        expect(record?.hideReasonType).toBe("誤検出");
      }
    });
  }
});

describe("論理削除後は、本人の他の操作APIも受け付けない", () => {
  /** 削除申請済みの候補を1件作る */
  async function createDeleted(messageId: string): Promise<number> {
    const candidateId = await createCandidate({ messageId });
    await callDeleteRequest(candidateId);
    return candidateId;
  }

  it("hide：404", async () => {
    const id = await createDeleted("msg-del-hide");
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");
    expect((await POST(...post(id))).status).toBe(404);
  });

  it("unhide：404", async () => {
    const id = await createDeleted("msg-del-unhide");
    const { POST } = await import("../app/api/self/candidates/[id]/unhide/route");
    expect((await POST(...post(id))).status).toBe(404);
  });

  it("self-use：404（振り返りフラグも変更できない）", async () => {
    const id = await createDeleted("msg-del-selfuse");
    const { POST } = await import("../app/api/self/candidates/[id]/self-use/route");
    expect((await POST(...post(id, { selfUseFlag: true }))).status).toBe(404);
    expect((await (await getRepo()).findById(CONN, id))?.selfUseFlag).toBe(false);
  });

  it("comments：404（コメントも追記できない）", async () => {
    const id = await createDeleted("msg-del-comment");
    const { POST } = await import("../app/api/self/candidates/[id]/comments/route");
    expect((await POST(...post(id, { commentText: "書けてはいけない" }))).status).toBe(404);
  });
});
