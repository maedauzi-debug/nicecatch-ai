/**
 * POST /api/manager/candidates/[id]/adopt・hide のRoute Handler自動テスト
 *。
 *
 * 【検証手法】selfCandidatesRoute.test.ts と同じパターン。
 * route.ts・_shared.ts本体は変更せず、vi.mockで認証（Better Auth）と
 * Repositoryの生成元だけを差し替え、実際のInMemory実装・処理順序はそのまま実行させる。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { CandidateEnrichment } from "@nicecatch/functions/repositories/candidateRepository";
import type { ManagerRepositories } from "@/lib/managerRepositories";
import type {
  InMemoryConnectionScopedCandidateRepository,
  InMemoryConnectionScopedOrgRelationRepository,
} from "@/lib/inMemoryManagerRepositories";

// insertSeedの第5引数（テスト用の固定Connection ID）
const CONN = "test-connection";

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

function baseSeed() {
  return {
    connectionId: CONN,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: `msg-${Math.random()}`,
    signalType: "reaction" as const,
    actorUserId: "member-oid",
    actorDisplayName: "配下メンバー",
    counterpartUserIds: [] as string[],
    messageDate: "2026-08-01T09:00:00Z",
    rawReactionTypes: ["👍"],
    sourceText: "対応しました",
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude" as const,
  };
}

const enrichment: CandidateEnrichment = {
  actionDetail: "テスト用の行動内容",
  summary: "テスト用の要約",
  evidenceText: "対応しました",
  categories: ["問題解決"],
  knowledgeCandidate: false,
  suggestedQuestions: [],
};

function makeParams(id: number) {
  return { params: Promise.resolve({ id: String(id) }) };
}

describe("POST /api/manager/candidates/[id]/adopt", () => {
  beforeEach(async () => {
    (await getSharedCandidateRepo()).clear();
    (await getSharedOrgRepo()).clear();
    mockSessionUser = null;
  });

  it("認証済み管理者は、配下メンバーの候補を採用でき、DBのstatusがadoptedになる", async () => {
    const candidateRepo = await getSharedCandidateRepo();
    const orgRepo = await getSharedOrgRepo();
    orgRepo.add({
      managerUserId: "manager-oid",
      memberUserId: "member-oid",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
    });
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(candidateId, "visible_to_manager");
    mockSessionUser = { entraObjectId: "manager-oid" };

    const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");
    const response = await POST(new Request("http://localhost/x"), makeParams(candidateId));

    expect(response.status).toBe(200);
    const record = await candidateRepo.findById(candidateId);
    expect(record?.status).toBe("adopted");
  });

  it("未認証の場合は401であり、statusは変更されない", async () => {
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    mockSessionUser = null;

    const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");
    const response = await POST(new Request("http://localhost/x"), makeParams(candidateId));

    expect(response.status).toBe(401);
    const record = await candidateRepo.findById(candidateId);
    expect(record?.status).toBe("pending_self_review");
  });

  it("配下メンバーではない候補への操作は403で拒否され、statusは変更されない", async () => {
    const candidateRepo = await getSharedCandidateRepo();
    // orgRepoには何も登録しない＝manager-oidは誰の管理者でもない
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    mockSessionUser = { entraObjectId: "manager-oid" };

    const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");
    const response = await POST(new Request("http://localhost/x"), makeParams(candidateId));

    expect(response.status).toBe(403);
    const record = await candidateRepo.findById(candidateId);
    expect(record?.status).toBe("pending_self_review");
  });

  it("対象候補が存在しない場合は404を返す", async () => {
    mockSessionUser = { entraObjectId: "manager-oid" };

    const { POST } = await import("../app/api/manager/candidates/[id]/adopt/route");
    const response = await POST(new Request("http://localhost/x"), makeParams(999999));

    expect(response.status).toBe(404);
  });
});

describe("POST /api/manager/candidates/[id]/hide", () => {
  beforeEach(async () => {
    (await getSharedCandidateRepo()).clear();
    (await getSharedOrgRepo()).clear();
    mockSessionUser = null;
  });

  async function setupAuthorizedCandidate() {
    const candidateRepo = await getSharedCandidateRepo();
    const orgRepo = await getSharedOrgRepo();
    orgRepo.add({
      managerUserId: "manager-oid",
      memberUserId: "member-oid",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
    });
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(candidateId, "visible_to_manager");
    mockSessionUser = { entraObjectId: "manager-oid" };
    return { candidateRepo, candidateId };
  }

  it("認証済み管理者は候補を非表示にでき、status・reasonType・hiddenByが保存される", async () => {
    const { candidateRepo, candidateId } = await setupAuthorizedCandidate();

    const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ reasonType: "誤検出" }),
      }),
      makeParams(candidateId),
    );

    expect(response.status).toBe(200);
    const record = await candidateRepo.findById(candidateId);
    expect(record?.status).toBe("hidden_by_manager");
    expect(record?.hideReasonType).toBe("誤検出");
    expect(record?.hiddenBy).toBe("manager");
  });

  it("reasonNoteを指定した場合、保存される", async () => {
    const { candidateRepo, candidateId } = await setupAuthorizedCandidate();

    const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");
    await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ reasonType: "その他", reasonNote: "補足メモ" }),
      }),
      makeParams(candidateId),
    );

    const record = await candidateRepo.findById(candidateId);
    expect(record?.hideReasonNote).toBe("補足メモ");
  });

  it("不正なreasonTypeの場合は400を返し、statusは変更されない", async () => {
    const { candidateRepo, candidateId } = await setupAuthorizedCandidate();

    const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ reasonType: "存在しない理由" }),
      }),
      makeParams(candidateId),
    );

    expect(response.status).toBe(400);
    const record = await candidateRepo.findById(candidateId);
    expect(record?.status).toBe("visible_to_manager");
  });

  it("未認証の場合は401", async () => {
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    mockSessionUser = null;

    const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ reasonType: "誤検出" }),
      }),
      makeParams(candidateId),
    );

    expect(response.status).toBe(401);
  });

  it("管理者ではない（配下に持たない）ユーザーは403", async () => {
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    mockSessionUser = { entraObjectId: "not-a-manager-oid" };

    const { POST } = await import("../app/api/manager/candidates/[id]/hide/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ reasonType: "誤検出" }),
      }),
      makeParams(candidateId),
    );

    expect(response.status).toBe(403);
  });
});

describe("POST /api/manager/candidates/bulk-adopt", () => {
  beforeEach(async () => {
    (await getSharedCandidateRepo()).clear();
    (await getSharedOrgRepo()).clear();
    mockSessionUser = null;
  });

  async function setupTwoAuthorizedCandidates() {
    const candidateRepo = await getSharedCandidateRepo();
    const orgRepo = await getSharedOrgRepo();
    orgRepo.add({
      managerUserId: "manager-oid",
      memberUserId: "member-oid",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
    });
    const seed1 = await candidateRepo.insertSeed(
      { ...baseSeed(), messageId: "bulk-msg-1" },
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    const seed2 = await candidateRepo.insertSeed(
      { ...baseSeed(), messageId: "bulk-msg-2" },
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(seed1.candidateId, "visible_to_manager");
    await candidateRepo.updateStatus(seed2.candidateId, "visible_to_manager");
    mockSessionUser = { entraObjectId: "manager-oid" };
    return { candidateRepo, ids: [seed1.candidateId, seed2.candidateId] };
  }

  it("正常系：1件を選択して一括採用できる", async () => {
    const { candidateRepo, ids } = await setupTwoAuthorizedCandidates();

    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ candidateIds: [ids[0]] }),
      }),
    );

    expect(response.status).toBe(200);
    const record = await candidateRepo.findById(ids[0]!);
    expect(record?.status).toBe("adopted");
  });

  it("正常系：複数件を選択して一括採用でき、全対象のstatusがadoptedになる", async () => {
    const { candidateRepo, ids } = await setupTwoAuthorizedCandidates();

    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ candidateIds: ids }),
      }),
    );

    expect(response.status).toBe(200);
    for (const id of ids) {
      const record = await candidateRepo.findById(id);
      expect(record?.status).toBe("adopted");
    }
  });

  it("未認証の場合は401であり、statusは変更されない", async () => {
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    mockSessionUser = null;

    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ candidateIds: [candidateId] }),
      }),
    );

    expect(response.status).toBe(401);
    const record = await candidateRepo.findById(candidateId);
    expect(record?.status).toBe("pending_self_review");
  });

  it("管理者ではない（配下に持たない）ユーザーは403で拒否される", async () => {
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    mockSessionUser = { entraObjectId: "not-a-manager-oid" };

    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ candidateIds: [candidateId] }),
      }),
    );

    expect(response.status).toBe(403);
    const record = await candidateRepo.findById(candidateId);
    expect(record?.status).toBe("pending_self_review");
  });

  it("データ整合性：配下ではない候補を1件でも含む場合、正当な候補も一切更新されない（全件拒否）", async () => {
    const { candidateRepo, ids } = await setupTwoAuthorizedCandidates();
    // 配下ではない第三の候補（別のactorUserId、org未登録）を追加
    const outsider = await candidateRepo.insertSeed(
      { ...baseSeed(), messageId: "bulk-msg-outsider", actorUserId: "outsider-oid" },
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );

    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ candidateIds: [...ids, outsider.candidateId] }),
      }),
    );

    expect(response.status).toBe(403);
    // 正当な2件も、拒否された1件のせいで一切更新されていないことを確認（全件失敗）
    for (const id of ids) {
      const record = await candidateRepo.findById(id);
      expect(record?.status).toBe("visible_to_manager");
    }
  });

  it("空配列は400で拒否される", async () => {
    mockSessionUser = { entraObjectId: "manager-oid" };

    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ candidateIds: [] }),
      }),
    );

    expect(response.status).toBe(400);
  });

  it("存在しないcandidateIdを含む場合は404で拒否され、他の候補も更新されない", async () => {
    const { candidateRepo, ids } = await setupTwoAuthorizedCandidates();

    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ candidateIds: [...ids, 999999] }),
      }),
    );

    expect(response.status).toBe(404);
    for (const id of ids) {
      const record = await candidateRepo.findById(id);
      expect(record?.status).toBe("visible_to_manager");
    }
  });

  it("不正な入力（数値以外を含む配列）は400で拒否される", async () => {
    mockSessionUser = { entraObjectId: "manager-oid" };

    const { POST } = await import("../app/api/manager/candidates/bulk-adopt/route");
    const response = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ candidateIds: [1, "not-a-number"] }),
      }),
    );

    expect(response.status).toBe(400);
  });
});
