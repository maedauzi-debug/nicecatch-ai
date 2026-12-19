/**
 * POST /api/manager/candidates/[id]/adopt・[id]/hide・bulk-adopt のRoute Handler
 * 自動テスト。
 *
 * 【スコープ】既存のRoute Handlerには専用テストファイルが存在しなかったため
 *、正常系・既存の配下外／存在しない候補の拒否に加え、
 * 今回追加したdeleted_at済み候補の拒否を検証する。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ManagerRepositories } from "@/lib/managerRepositories";
import type {
  InMemoryConnectionScopedCandidateRepository,
  InMemoryConnectionScopedOrgRelationRepository,
} from "@/lib/inMemoryManagerRepositories";

// insertSeedの第5引数（テスト用の固定Connection ID）
const CONN = "test-connection";

// candidateExtraction.tsのCandidateSeed・candidateRepository.tsのCandidateEnrichmentは
// package.jsonのexportsサブパスとして公開されていないため、テストに必要な最小限の
// プロパティだけをinline型として定義する（不要なexports変更を避けるため）。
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

// manager APIのRepositoryを、Connection境界付きのインメモリ実装に差し替える。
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
      candidateRepository: InMemoryConnectionScopedCandidateRepository;
      orgRelationRepository: InMemoryConnectionScopedOrgRelationRepository;
    };
  };
  return mod.__testRepositories;
}

/** 候補の保持先（insertSeedの第5引数CONNで、候補はCONNのConnectionに属する） */
async function getSharedCandidateRepo() {
  return (await getTestRepositories()).candidateRepository.store;
}

/** CONNのConnectionの組織関係 */
async function getSharedOrgRepo() {
  return (await getTestRepositories()).orgRelationRepository.forConnection(CONN);
}

function makeSeed(overrides: Partial<TestCandidateSeed> = {}): TestCandidateSeed {
  return {
    connectionId: CONN,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorUserId: "member-1",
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

function makeEnrichment(overrides: Partial<TestCandidateEnrichment> = {}): TestCandidateEnrichment {
  return {
    actionDetail: "テスト用の行動内容",
    summary: "テスト用の要約",
    evidenceText: "テスト用の根拠抜粋",
    categories: ["問題解決"],
    knowledgeCandidate: false,
    suggestedQuestions: [],
    ...overrides,
  };
}

/** 配下メンバーmember-1を持つmanager-oidとしてセットアップし、候補を1件作成する */
async function setupManagerWithCandidate(messageId = "msg-1") {
  const orgRepo = await getSharedOrgRepo();
  orgRepo.add({
    managerUserId: "manager-oid",
    memberUserId: "member-1",
    source: "entra",
    validFrom: "2026-01-01",
    validTo: undefined,
  });
  mockSessionUser = { entraObjectId: "manager-oid" };

  const candidateRepo = await getSharedCandidateRepo();
  const { candidateId } = await candidateRepo.insertSeed(
    makeSeed({ messageId }),
    makeEnrichment(),
    "2026-08-02T00:00:00Z",
    "2026-08-05T00:00:00Z",
    CONN,
  );
  // insertSeed直後のstatusはpending_self_review（本人確認期間中）で、
  // 管理者の一覧（filterForManager）には出ない。この状態の候補は
  // 操作系APIからも404で拒否されるようになったため、管理者が実際に操作しうる状態
  // （visible_to_manager）へ進めてから検証する。pending_self_review・hidden_by_selfが
  // 拒否されること自体は managerStatusGuardAndComments.test.ts で検証する。
  await (
    await getTestRepositories()
  ).candidateRepository.updateStatus(CONN, candidateId, "visible_to_manager");
  return candidateId;
}

describe("POST /api/manager/candidates/[id]/adopt", () => {
  beforeEach(async () => {
    (await getSharedCandidateRepo()).clear();
    (await getSharedOrgRepo()).clear();
    mockSessionUser = null;
  });

  it("正常系：配下メンバーの候補を採用できる", async () => {
    const candidateId = await setupManagerWithCandidate();
    const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");

    const response = await POST(new Request("http://localhost", { method: "POST" }), {
      params: Promise.resolve({ id: String(candidateId) }),
    });

    expect(response.status).toBe(200);
  });

  it("未認証：401", async () => {
    const candidateId = await setupManagerWithCandidate();
    mockSessionUser = null;
    const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");

    const response = await POST(new Request("http://localhost", { method: "POST" }), {
      params: Promise.resolve({ id: String(candidateId) }),
    });

    expect(response.status).toBe(401);
  });

  it("存在しない候補ID：404", async () => {
    await setupManagerWithCandidate();
    const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");

    const response = await POST(new Request("http://localhost", { method: "POST" }), {
      params: Promise.resolve({ id: "999999" }),
    });

    expect(response.status).toBe(404);
  });

  it("配下外の候補：403", async () => {
    const orgRepo = await getSharedOrgRepo();
    orgRepo.add({
      managerUserId: "manager-oid",
      memberUserId: "member-1",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
    });
    mockSessionUser = { entraObjectId: "manager-oid" };
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "other-member", messageId: "msg-other" }),
      makeEnrichment(),
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");

    const response = await POST(new Request("http://localhost", { method: "POST" }), {
      params: Promise.resolve({ id: String(candidateId) }),
    });

    expect(response.status).toBe(403);
  });

  it("deleted_at済みの候補：404（確定した人間判断）", async () => {
    const candidateId = await setupManagerWithCandidate();
    const candidateRepo = await getSharedCandidateRepo();
    await candidateRepo.softDeleteByActorUserId("member-1", "2026-08-10T00:00:00Z");
    const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");

    const response = await POST(new Request("http://localhost", { method: "POST" }), {
      params: Promise.resolve({ id: String(candidateId) }),
    });

    expect(response.status).toBe(404);
  });
});

describe("POST /api/manager/candidates/[id]/hide", () => {
  beforeEach(async () => {
    (await getSharedCandidateRepo()).clear();
    (await getSharedOrgRepo()).clear();
    mockSessionUser = null;
  });

  it("正常系：配下メンバーの候補を非表示にできる", async () => {
    const candidateId = await setupManagerWithCandidate();
    const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");

    const response = await POST(
      new Request("http://localhost", {
        method: "POST",
        body: JSON.stringify({ reasonType: "誤検出" }),
      }),
      { params: Promise.resolve({ id: String(candidateId) }) },
    );

    expect(response.status).toBe(200);
  });

  it("不正なreasonType：400", async () => {
    const candidateId = await setupManagerWithCandidate();
    const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");

    const response = await POST(
      new Request("http://localhost", {
        method: "POST",
        body: JSON.stringify({ reasonType: "不正な理由" }),
      }),
      { params: Promise.resolve({ id: String(candidateId) }) },
    );

    expect(response.status).toBe(400);
  });

  it("deleted_at済みの候補：404（確定した人間判断）", async () => {
    const candidateId = await setupManagerWithCandidate();
    const candidateRepo = await getSharedCandidateRepo();
    await candidateRepo.softDeleteByActorUserId("member-1", "2026-08-10T00:00:00Z");
    const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");

    const response = await POST(
      new Request("http://localhost", {
        method: "POST",
        body: JSON.stringify({ reasonType: "誤検出" }),
      }),
      { params: Promise.resolve({ id: String(candidateId) }) },
    );

    expect(response.status).toBe(404);
  });
});

describe("POST /api/manager/candidates/bulk-adopt", () => {
  beforeEach(async () => {
    (await getSharedCandidateRepo()).clear();
    (await getSharedOrgRepo()).clear();
    mockSessionUser = null;
  });

  it("正常系：複数候補を一括採用できる", async () => {
    const id1 = await setupManagerWithCandidate("msg-1");
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId: id2 } = await candidateRepo.insertSeed(
      makeSeed({ messageId: "msg-2" }),
      makeEnrichment(),
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    // 2件目も、1件目（setupManagerWithCandidate）と同じく管理者が操作できる状態にする。
    await (
      await getTestRepositories()
    ).candidateRepository.updateStatus(CONN, id2, "visible_to_manager");
    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");

    const response = await POST(
      new Request("http://localhost", {
        method: "POST",
        body: JSON.stringify({ candidateIds: [id1, id2] }),
      }),
    );

    expect(response.status).toBe(200);
  });

  it("空配列：400", async () => {
    await setupManagerWithCandidate();
    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");

    const response = await POST(
      new Request("http://localhost", {
        method: "POST",
        body: JSON.stringify({ candidateIds: [] }),
      }),
    );

    expect(response.status).toBe(400);
  });

  it("deleted_at済み候補を1件でも含む場合：全体を404で拒否する（既存all-or-nothing方針の踏襲）", async () => {
    const orgRepo = await getSharedOrgRepo();
    orgRepo.add({
      managerUserId: "manager-oid",
      memberUserId: "member-1",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
    });
    orgRepo.add({
      managerUserId: "manager-oid",
      memberUserId: "member-2",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
    });
    mockSessionUser = { entraObjectId: "manager-oid" };
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId: id1 } = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "member-1", messageId: "msg-1" }),
      makeEnrichment(),
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    const { candidateId: id2 } = await candidateRepo.insertSeed(
      makeSeed({ actorUserId: "member-2", messageId: "msg-2" }),
      makeEnrichment(),
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    // member-2のみを論理削除する（id1は生きたまま、id2だけdeleted_at設定）。
    await candidateRepo.softDeleteByActorUserId("member-2", "2026-08-10T00:00:00Z");
    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");

    const response = await POST(
      new Request("http://localhost", {
        method: "POST",
        body: JSON.stringify({ candidateIds: [id1, id2] }),
      }),
    );

    expect(response.status).toBe(404);
  });
});
