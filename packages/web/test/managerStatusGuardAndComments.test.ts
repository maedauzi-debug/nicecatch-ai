/**
 * 管理者APIのstatusガードと管理者コメントのRoute Handler自動テスト。
 *
 * 【statusガード（FR-402・FR-408）】一覧（GET /api/manager/candidates）は
 * visibilityFilter.tsのfilterForManagerでpending_self_review・hidden_by_selfを除外するが、
 * 操作系API（adopt・hide・bulk-adopt）はstatusを検証していなかった。candidate_idは連番の
 * bigintで推測できるため、一覧に出ない候補のIDを直接指定すれば操作が成立する状態だった
 *。ここでは、その経路が404で閉じていることを検証する。
 *
 * 【管理者コメント（FR-403）】「候補ごとに採用／非表示／コメント追加の操作ができる」のうち
 * 未実装だったコメント部分。既存のauthorizeManagerForCandidateを使うため、配下判定・
 * Connection境界・statusガードがそのまま効くことも併せて検証する。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type {
  InMemoryConnectionScopedCandidateRepository,
  InMemoryConnectionScopedOrgRelationRepository,
  InMemoryConnectionScopedCandidateCommentRepository,
} from "@/lib/inMemoryManagerRepositories";

const CONN = "test-connection";
const OTHER_CONN = "other-connection";
const MANAGER_OID = "manager-oid";
const MEMBER_OID = "member-1";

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

vi.mock("@/lib/managerRepositories", async () => {
  const {
    InMemoryConnectionScopedCandidateRepository,
    InMemoryConnectionScopedOrgRelationRepository,
  } = await import("@/lib/inMemoryManagerRepositories");
  const repositories = {
    candidateRepository: new InMemoryConnectionScopedCandidateRepository(),
    orgRelationRepository: new InMemoryConnectionScopedOrgRelationRepository(),
  };
  return { getManagerRepositories: () => repositories, __testRepositories: repositories };
});

vi.mock("@/lib/commentRepositories", async () => {
  const { InMemoryConnectionScopedCandidateCommentRepository } =
    await import("@/lib/inMemoryManagerRepositories");
  const commentRepository = new InMemoryConnectionScopedCandidateCommentRepository();
  return {
    getCandidateCommentRepository: () => commentRepository,
    __testCommentRepository: commentRepository,
  };
});

let mockManagerOid: string | null = MANAGER_OID;

vi.mock("@/lib/connectionContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/connectionContext")>();
  return {
    ...actual,
    getConnectionContext: vi.fn(async () =>
      mockManagerOid
        ? {
            ok: true,
            context: {
              connectionId: CONN,
              organizationId: "org-default",
              nicecatchUserId: "user-manager",
              mUserId: mockManagerOid,
              membershipRole: "member",
            },
          }
        : { ok: false, status: 401 },
    ),
  };
});

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

async function getRepos() {
  const mod = (await import("@/lib/managerRepositories")) as unknown as {
    __testRepositories: {
      candidateRepository: InMemoryConnectionScopedCandidateRepository;
      orgRelationRepository: InMemoryConnectionScopedOrgRelationRepository;
    };
  };
  return mod.__testRepositories;
}

async function getStore() {
  return (await getRepos()).candidateRepository.store;
}

async function getOrgRepo() {
  return (await getRepos()).orgRelationRepository.forConnection(CONN);
}

async function getCommentRepo() {
  const mod = (await import("@/lib/commentRepositories")) as unknown as {
    __testCommentRepository: InMemoryConnectionScopedCandidateCommentRepository;
  };
  return mod.__testCommentRepository;
}

function makeSeed(overrides: Partial<TestCandidateSeed> = {}): TestCandidateSeed {
  return {
    connectionId: CONN,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorUserId: MEMBER_OID,
    actorDisplayName: "山田 太郎",
    counterpartUserIds: ["u2"],
    messageDate: "2026-08-01T09:00:00Z",
    rawReactionTypes: ["like"],
    sourceText: "ありがとうございます",
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude" as const,
    ...overrides,
  };
}

function makeEnrichment(): TestCandidateEnrichment {
  return {
    actionDetail: "テスト用の行動内容",
    summary: "テスト用の要約",
    evidenceText: "テスト用の根拠抜粋",
    categories: ["問題解決"],
    knowledgeCandidate: false,
    suggestedQuestions: [],
  };
}

async function createCandidate(
  overrides: Partial<TestCandidateSeed> = {},
  connectionId = CONN,
): Promise<number> {
  const store = await getStore();
  const { candidateId } = await store.insertSeed(
    makeSeed({ ...overrides, connectionId }),
    makeEnrichment(),
    "2026-08-02T00:00:00Z",
    "2026-08-05T00:00:00Z",
    connectionId,
  );
  return candidateId;
}

/** 配下メンバーMEMBER_OIDを持つ管理者としてセットアップする */
async function setupManager() {
  (await getOrgRepo()).add({
    managerUserId: MANAGER_OID,
    memberUserId: MEMBER_OID,
    source: "entra",
    validFrom: "2026-01-01",
    validTo: undefined,
  });
  mockManagerOid = MANAGER_OID;
}

function post(id: number | string, body?: unknown): [Request, { params: Promise<{ id: string }> }] {
  const init: RequestInit = { method: "POST" };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  return [new Request("http://localhost", init), { params: Promise.resolve({ id: String(id) }) }];
}

beforeEach(async () => {
  (await getStore()).clear();
  (await getOrgRepo()).clear();
  (await getCommentRepo()).clear();
  mockManagerOid = MANAGER_OID;
});

/** 一覧に出ない（管理者が操作できない）status */
const HIDDEN_FROM_MANAGER = ["pending_self_review", "hidden_by_self"] as const;

describe("管理者APIのstatusガード（FR-402・FR-408）", () => {
  for (const status of HIDDEN_FROM_MANAGER) {
    it(`status=${status} の候補はadoptできない（404・statusも変わらない）`, async () => {
      await setupManager();
      const candidateId = await createCandidate();
      if (status !== "pending_self_review") {
        await (await getRepos()).candidateRepository.updateStatus(CONN, candidateId, status);
      }
      const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");

      const response = await POST(...post(candidateId));
      expect(response.status).toBe(404);
      expect(
        (await (await getRepos()).candidateRepository.findById(CONN, candidateId))?.status,
      ).toBe(status);
    });

    it(`status=${status} の候補はhideできない（404・statusも変わらない）`, async () => {
      await setupManager();
      const candidateId = await createCandidate();
      if (status !== "pending_self_review") {
        await (await getRepos()).candidateRepository.updateStatus(CONN, candidateId, status);
      }
      const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");

      const response = await POST(...post(candidateId, { reasonType: "誤検出" }));
      expect(response.status).toBe(404);
      const record = await (await getRepos()).candidateRepository.findById(CONN, candidateId);
      expect(record?.status).toBe(status);
      expect(record?.hideReasonType).toBeUndefined();
    });

    it(`status=${status} の候補にはコメントを追加できない（404・保存もされない）`, async () => {
      await setupManager();
      const candidateId = await createCandidate();
      if (status !== "pending_self_review") {
        await (await getRepos()).candidateRepository.updateStatus(CONN, candidateId, status);
      }
      const { POST } = await import("../app/api/manager/candidates/[id]/comments/route");

      const response = await POST(...post(candidateId, { commentText: "書けてはいけない" }));
      expect(response.status).toBe(404);
      const stored = await (await getCommentRepo()).findByCandidateIds(CONN, [candidateId]);
      expect(stored.get(candidateId)).toBeUndefined();
    });
  }

  it("bulk-adopt：対象に1件でも操作できないstatusが含まれると全体を拒否する（404・どの候補も変わらない）", async () => {
    await setupManager();
    const okId = await createCandidate({ messageId: "msg-ok" });
    await (await getRepos()).candidateRepository.updateStatus(CONN, okId, "visible_to_manager");
    const hiddenId = await createCandidate({ messageId: "msg-hidden" });
    await (await getRepos()).candidateRepository.updateStatus(CONN, hiddenId, "hidden_by_self");

    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");
    const response = await POST(
      new Request("http://localhost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidateIds: [okId, hiddenId] }),
      }),
    );

    expect(response.status).toBe(404);
    // 既存のall-or-nothing方針どおり、操作できる側の候補も採用されない。
    const repo = (await getRepos()).candidateRepository;
    expect((await repo.findById(CONN, okId))?.status).toBe("visible_to_manager");
    expect((await repo.findById(CONN, hiddenId))?.status).toBe("hidden_by_self");
  });

  it("回帰確認：visible_to_managerの候補は、これまでどおり採用できる", async () => {
    await setupManager();
    const candidateId = await createCandidate();
    await (
      await getRepos()
    ).candidateRepository.updateStatus(CONN, candidateId, "visible_to_manager");
    const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");

    const response = await POST(...post(candidateId));
    expect(response.status).toBe(200);
    expect((await (await getRepos()).candidateRepository.findById(CONN, candidateId))?.status).toBe(
      "adopted",
    );
  });

  it("回帰確認：adoptedの候補は、これまでどおり非表示にできる", async () => {
    await setupManager();
    const candidateId = await createCandidate();
    await (await getRepos()).candidateRepository.updateStatus(CONN, candidateId, "adopted");
    const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");

    const response = await POST(...post(candidateId, { reasonType: "対象外" }));
    expect(response.status).toBe(200);
    expect((await (await getRepos()).candidateRepository.findById(CONN, candidateId))?.status).toBe(
      "hidden_by_manager",
    );
  });
});

describe("GET/POST /api/manager/candidates/[id]/comments（FR-403：管理者コメント）", () => {
  /** 操作可能なstatus（visible_to_manager）の配下候補を1件用意する */
  async function setupOperableCandidate(messageId = "msg-1"): Promise<number> {
    await setupManager();
    const candidateId = await createCandidate({ messageId });
    await (
      await getRepos()
    ).candidateRepository.updateStatus(CONN, candidateId, "visible_to_manager");
    return candidateId;
  }

  it("正常系：コメントを保存し、GETで読み戻せる", async () => {
    const candidateId = await setupOperableCandidate();
    const { POST, GET } = await import("../app/api/manager/candidates/[id]/comments/route");

    const postRes = await POST(...post(candidateId, { commentText: "1on1でこの件を聞く" }));
    expect(postRes.status).toBe(201);

    const getRes = await GET(...post(candidateId));
    expect(getRes.status).toBe(200);
    const body = (await getRes.json()) as {
      comments: { authorType: string; commentText: string; authorAadObjectId: string }[];
    };
    expect(body.comments).toHaveLength(1);
    expect(body.comments[0]!.authorType).toBe("manager");
    expect(body.comments[0]!.commentText).toBe("1on1でこの件を聞く");
    // author_user_idはクライアントから受け取らず、セッションから解決した管理者のIDを使う。
    expect(body.comments[0]!.authorAadObjectId).toBe(MANAGER_OID);
  });

  it("配下外の候補：403（保存もされない）", async () => {
    await setupManager();
    const candidateId = await createCandidate({
      actorUserId: "other-member",
      messageId: "msg-other",
    });
    await (
      await getRepos()
    ).candidateRepository.updateStatus(CONN, candidateId, "visible_to_manager");
    const { POST } = await import("../app/api/manager/candidates/[id]/comments/route");

    const response = await POST(...post(candidateId, { commentText: "書けてはいけない" }));
    expect(response.status).toBe(403);
    const stored = await (await getCommentRepo()).findByCandidateIds(CONN, [candidateId]);
    expect(stored.get(candidateId)).toBeUndefined();
  });

  it("別Connectionの候補：404（Connection境界）", async () => {
    await setupManager();
    const candidateId = await createCandidate({ messageId: "msg-other-conn" }, OTHER_CONN);
    const { POST } = await import("../app/api/manager/candidates/[id]/comments/route");

    expect((await POST(...post(candidateId, { commentText: "境界越え" }))).status).toBe(404);
  });

  it("存在しない候補ID：404", async () => {
    await setupOperableCandidate();
    const { POST } = await import("../app/api/manager/candidates/[id]/comments/route");

    expect((await POST(...post("999999", { commentText: "なし" }))).status).toBe(404);
  });

  it("未認証：401", async () => {
    const candidateId = await setupOperableCandidate();
    mockManagerOid = null;
    const { POST } = await import("../app/api/manager/candidates/[id]/comments/route");

    expect((await POST(...post(candidateId, { commentText: "未認証" }))).status).toBe(401);
  });

  it("空文字・空白のみ・上限超過：400", async () => {
    const candidateId = await setupOperableCandidate();
    const { POST } = await import("../app/api/manager/candidates/[id]/comments/route");

    expect((await POST(...post(candidateId, { commentText: "" }))).status).toBe(400);
    expect((await POST(...post(candidateId, { commentText: "  " }))).status).toBe(400);
    expect((await POST(...post(candidateId, { commentText: "あ".repeat(1001) }))).status).toBe(400);
  });

  it("採用済み・非表示済みの候補にもコメントを追加できる（statusを変えない操作のため）", async () => {
    const candidateId = await setupOperableCandidate();
    await (await getRepos()).candidateRepository.updateStatus(CONN, candidateId, "adopted");
    const { POST } = await import("../app/api/manager/candidates/[id]/comments/route");

    expect((await POST(...post(candidateId, { commentText: "採用後のメモ" }))).status).toBe(201);
    expect((await (await getRepos()).candidateRepository.findById(CONN, candidateId))?.status).toBe(
      "adopted",
    );
  });
});
