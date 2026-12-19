/**
 * GET /api/manager/candidates のRoute Handler自動テスト。
 * selfCandidatesRoute.test.ts・managerCandidatesRoute.test.ts
 * と同じ検証パターンを踏襲する。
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

function baseSeed(overrides: Record<string, unknown> = {}) {
  return {
    connectionId: CONN,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: `msg-${Math.random()}`,
    signalType: "reaction" as const,
    actorUserId: "member-oid",
    actorDisplayName: "配下メンバー",
    counterpartUserIds: ["counterpart-oid"] as string[],
    messageDate: "2026-08-01T09:00:00Z",
    rawReactionTypes: ["👍"],
    sourceText: "対応しました",
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude" as const,
    ...overrides,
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

describe("GET /api/manager/candidates", () => {
  beforeEach(async () => {
    (await getSharedCandidateRepo()).clear();
    (await getSharedOrgRepo()).clear();
    mockSessionUser = null;
  });

  async function setupManagerWithMember() {
    const orgRepo = await getSharedOrgRepo();
    orgRepo.add({
      managerUserId: "manager-oid",
      memberUserId: "member-oid",
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
    });
    mockSessionUser = { entraObjectId: "manager-oid" };
  }

  it("Manager正常取得：配下メンバーのvisible_to_manager候補が返る", async () => {
    await setupManagerWithMember();
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(candidateId, "visible_to_manager");

    const { GET } = await import("../app/api/manager/candidates/route");
    const response = await GET(new Request("http://localhost/api/manager/candidates"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.candidates).toHaveLength(1);
    expect(body.candidates[0].actorAadObjectId).toBe("member-oid");
  });

  it("未認証：401を返す", async () => {
    mockSessionUser = null;

    const { GET } = await import("../app/api/manager/candidates/route");
    const response = await GET(new Request("http://localhost/api/manager/candidates"));

    expect(response.status).toBe(401);
  });

  it("Member（配下を持たない認証ユーザー）：候補は返らない", async () => {
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(candidateId, "visible_to_manager");
    // orgRepoには何も登録しない＝配下メンバーがいない
    mockSessionUser = { entraObjectId: "manager-oid" };

    const { GET } = await import("../app/api/manager/candidates/route");
    const response = await GET(new Request("http://localhost/api/manager/candidates"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.candidates).toEqual([]);
  });

  it("deleted_at済み候補除外：論理削除済みの候補は一覧に含まれない（確定仕様）", async () => {
    await setupManagerWithMember();
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(candidateId, "visible_to_manager");
    await candidateRepo.softDeleteByActorUserId("member-oid", "2026-08-10T00:00:00Z");

    const { GET } = await import("../app/api/manager/candidates/route");
    const response = await GET(new Request("http://localhost/api/manager/candidates"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.candidates).toEqual([]);
  });

  it("counterpartUserIds返却：ID配列がそのまま返る", async () => {
    await setupManagerWithMember();
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed({ counterpartUserIds: ["u-a", "u-b"] }),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(candidateId, "visible_to_manager");

    const { GET } = await import("../app/api/manager/candidates/route");
    const response = await GET(new Request("http://localhost/api/manager/candidates"));
    const body = await response.json();

    expect(body.candidates[0].counterpartUserIds).toEqual(["u-a", "u-b"]);
  });

  it("displayName問い合わせが発生しない：レスポンスにactorIsGuest等の追加解決フィールドが含まれない", async () => {
    await setupManagerWithMember();
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed(),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(candidateId, "visible_to_manager");

    const { GET } = await import("../app/api/manager/candidates/route");
    const response = await GET(new Request("http://localhost/api/manager/candidates"));
    const body = await response.json();

    expect(body.candidates[0]).not.toHaveProperty("actorIsGuest");
    expect(body.candidates[0]).not.toHaveProperty("counterparts"); // displayName込みの構造化型ではない
  });

  it("候補0件でも200・空配列を返す", async () => {
    await setupManagerWithMember();

    const { GET } = await import("../app/api/manager/candidates/route");
    const response = await GET(new Request("http://localhost/api/manager/candidates"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.candidates).toEqual([]);
  });
});

describe("GET /api/manager/candidates（絞込・並び順）", () => {
  beforeEach(async () => {
    (await getSharedCandidateRepo()).clear();
    (await getSharedOrgRepo()).clear();
    mockSessionUser = null;
  });

  async function setupManagerWithMembers(memberUserIds: string[]) {
    const orgRepo = await getSharedOrgRepo();
    for (const memberUserId of memberUserIds) {
      orgRepo.add({
        managerUserId: "manager-oid",
        memberUserId,
        source: "entra",
        validFrom: "2026-01-01",
        validTo: undefined,
      });
    }
    mockSessionUser = { entraObjectId: "manager-oid" };
  }

  async function insertVisibleCandidate(overrides: Record<string, unknown> = {}) {
    const candidateRepo = await getSharedCandidateRepo();
    const { candidateId } = await candidateRepo.insertSeed(
      baseSeed({ actorUserId: "member-a", ...overrides }),
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(candidateId, "visible_to_manager");
    return candidateId;
  }

  function call(query: string) {
    return import("../app/api/manager/candidates/route").then(({ GET }) =>
      GET(new Request(`http://localhost/api/manager/candidates${query}`)),
    );
  }

  // --- actorUserId ---
  it("actorUserId単一指定：一致する候補のみ返る", async () => {
    await setupManagerWithMembers(["member-a", "member-b"]);
    await insertVisibleCandidate({ actorUserId: "member-a", messageId: "m1" });
    await insertVisibleCandidate({ actorUserId: "member-b", messageId: "m2" });

    const response = await call("?actorUserId=member-a");
    const body = await response.json();

    expect(body.candidates).toHaveLength(1);
    expect(body.candidates[0].actorAadObjectId).toBe("member-a");
  });

  it("actorUserId複数指定（軸内OR）：いずれかに一致する候補が返る", async () => {
    await setupManagerWithMembers(["member-a", "member-b", "member-c"]);
    await insertVisibleCandidate({ actorUserId: "member-a", messageId: "m1" });
    await insertVisibleCandidate({ actorUserId: "member-b", messageId: "m2" });
    await insertVisibleCandidate({ actorUserId: "member-c", messageId: "m3" });

    const response = await call("?actorUserId=member-a,member-b");
    const body = await response.json();

    expect(body.candidates).toHaveLength(2);
  });

  it("配下外のactorUserIdを指定：空配列（400にしない）", async () => {
    await setupManagerWithMembers(["member-a"]);
    await insertVisibleCandidate({ actorUserId: "member-a", messageId: "m1" });

    const response = await call("?actorUserId=outsider-oid");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.candidates).toEqual([]);
  });

  it("存在しないactorUserIdを指定：空配列（400にしない）", async () => {
    await setupManagerWithMembers(["member-a"]);
    await insertVisibleCandidate({ actorUserId: "member-a", messageId: "m1" });

    const response = await call("?actorUserId=nonexistent");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.candidates).toEqual([]);
  });

  // --- 期間 ---
  it("fromのみ指定：指定日以降の候補のみ返る", async () => {
    await setupManagerWithMembers(["member-a"]);
    await insertVisibleCandidate({ messageId: "m1", messageDate: "2026-01-01T00:00:00Z" });
    await insertVisibleCandidate({ messageId: "m2", messageDate: "2026-06-01T00:00:00Z" });

    const response = await call("?from=2026-03-01T00:00:00Z");
    const body = await response.json();

    expect(body.candidates).toHaveLength(1);
    expect(body.candidates[0].messageDate).toBe("2026-06-01T00:00:00Z");
  });

  it("toのみ指定：指定日以前の候補のみ返る", async () => {
    await setupManagerWithMembers(["member-a"]);
    await insertVisibleCandidate({ messageId: "m1", messageDate: "2026-01-01T00:00:00Z" });
    await insertVisibleCandidate({ messageId: "m2", messageDate: "2026-06-01T00:00:00Z" });

    const response = await call("?to=2026-03-01T00:00:00Z");
    const body = await response.json();

    expect(body.candidates).toHaveLength(1);
    expect(body.candidates[0].messageDate).toBe("2026-01-01T00:00:00Z");
  });

  it("from + to：範囲内の候補のみ返る", async () => {
    await setupManagerWithMembers(["member-a"]);
    await insertVisibleCandidate({ messageId: "m1", messageDate: "2026-01-01T00:00:00Z" });
    await insertVisibleCandidate({ messageId: "m2", messageDate: "2026-06-01T00:00:00Z" });
    await insertVisibleCandidate({ messageId: "m3", messageDate: "2026-12-01T00:00:00Z" });

    const response = await call("?from=2026-03-01T00:00:00Z&to=2026-09-01T00:00:00Z");
    const body = await response.json();

    expect(body.candidates).toHaveLength(1);
    expect(body.candidates[0].messageDate).toBe("2026-06-01T00:00:00Z");
  });

  it("境界値：fromと同時刻のmessageDateは含まれる", async () => {
    await setupManagerWithMembers(["member-a"]);
    await insertVisibleCandidate({ messageId: "m1", messageDate: "2026-03-01T00:00:00Z" });

    const response = await call("?from=2026-03-01T00:00:00Z");
    const body = await response.json();

    expect(body.candidates).toHaveLength(1);
  });

  it("不正な日付形式：400を返す", async () => {
    await setupManagerWithMembers(["member-a"]);

    const response = await call("?from=not-a-date");

    expect(response.status).toBe(400);
  });

  it("from > to：400を返す", async () => {
    await setupManagerWithMembers(["member-a"]);

    const response = await call("?from=2026-06-01T00:00:00Z&to=2026-01-01T00:00:00Z");

    expect(response.status).toBe(400);
  });

  // --- category ---
  it("category単一指定：一致する候補のみ返る", async () => {
    await setupManagerWithMembers(["member-a"]);
    const candidateRepo = await getSharedCandidateRepo();
    const s1 = await candidateRepo.insertSeed(
      baseSeed({ actorUserId: "member-a", messageId: "m1" }),
      { ...enrichment, categories: ["問題解決"] },
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(s1.candidateId, "visible_to_manager");
    const s2 = await candidateRepo.insertSeed(
      baseSeed({ actorUserId: "member-a", messageId: "m2" }),
      { ...enrichment, categories: ["感謝"] },
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(s2.candidateId, "visible_to_manager");

    const response = await call("?category=問題解決");
    const body = await response.json();

    expect(body.candidates).toHaveLength(1);
    expect(body.candidates[0].categories).toEqual(["問題解決"]);
  });

  it("category複数指定（軸内OR）：いずれかを含む候補が返る", async () => {
    await setupManagerWithMembers(["member-a"]);
    const candidateRepo = await getSharedCandidateRepo();
    const s1 = await candidateRepo.insertSeed(
      baseSeed({ actorUserId: "member-a", messageId: "m1" }),
      { ...enrichment, categories: ["問題解決"] },
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(s1.candidateId, "visible_to_manager");
    const s2 = await candidateRepo.insertSeed(
      baseSeed({ actorUserId: "member-a", messageId: "m2" }),
      { ...enrichment, categories: ["感謝"] },
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(s2.candidateId, "visible_to_manager");
    const s3 = await candidateRepo.insertSeed(
      baseSeed({ actorUserId: "member-a", messageId: "m3" }),
      { ...enrichment, categories: ["知識共有"] },
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(s3.candidateId, "visible_to_manager");

    const response = await call("?category=問題解決,感謝");
    const body = await response.json();

    expect(body.candidates).toHaveLength(2);
  });

  it("複数カテゴリを持つ候補：要素一致で正しく判定される（部分一致ではない）", async () => {
    await setupManagerWithMembers(["member-a"]);
    const candidateRepo = await getSharedCandidateRepo();
    // 「レビュー」という指定カテゴリ文字列を含まない「コードレビュー」というカテゴリで
    // 誤ってヒットしないことを確認（LIKE部分一致を行っていないことの実測確認）。
    const s1 = await candidateRepo.insertSeed(
      baseSeed({ actorUserId: "member-a", messageId: "m1" }),
      { ...enrichment, categories: ["コードレビュー"] },
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(s1.candidateId, "visible_to_manager");

    const response = await call("?category=レビュー");
    const body = await response.json();

    expect(body.candidates).toEqual([]);
  });

  // --- 軸間AND ---
  it("軸間AND：actorUserId + 期間", async () => {
    await setupManagerWithMembers(["member-a", "member-b"]);
    await insertVisibleCandidate({
      actorUserId: "member-a",
      messageId: "m1",
      messageDate: "2026-01-01T00:00:00Z",
    });
    await insertVisibleCandidate({
      actorUserId: "member-a",
      messageId: "m2",
      messageDate: "2026-06-01T00:00:00Z",
    });
    await insertVisibleCandidate({
      actorUserId: "member-b",
      messageId: "m3",
      messageDate: "2026-06-01T00:00:00Z",
    });

    const response = await call("?actorUserId=member-a&from=2026-03-01T00:00:00Z");
    const body = await response.json();

    expect(body.candidates).toHaveLength(1);
    expect(body.candidates[0].actorAadObjectId).toBe("member-a");
    expect(body.candidates[0].messageDate).toBe("2026-06-01T00:00:00Z");
  });

  it("軸間AND：actorUserId + 期間 + category すべて満たす場合のみ返る", async () => {
    await setupManagerWithMembers(["member-a"]);
    const candidateRepo = await getSharedCandidateRepo();
    const match = await candidateRepo.insertSeed(
      baseSeed({ actorUserId: "member-a", messageId: "m1", messageDate: "2026-06-01T00:00:00Z" }),
      { ...enrichment, categories: ["問題解決"] },
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(match.candidateId, "visible_to_manager");
    // カテゴリが一致しない
    const noMatch = await candidateRepo.insertSeed(
      baseSeed({ actorUserId: "member-a", messageId: "m2", messageDate: "2026-06-01T00:00:00Z" }),
      { ...enrichment, categories: ["感謝"] },
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await candidateRepo.updateStatus(noMatch.candidateId, "visible_to_manager");

    const response = await call(
      "?actorUserId=member-a&from=2026-01-01T00:00:00Z&category=問題解決",
    );
    const body = await response.json();

    expect(body.candidates).toHaveLength(1);
    expect(body.candidates[0].actorAadObjectId).toBe("member-a");
  });

  // --- 不正入力 ---
  it("actorUserIdに空のカンマ要素を含む：400を返す", async () => {
    await setupManagerWithMembers(["member-a"]);

    const response = await call("?actorUserId=member-a,,member-b");

    expect(response.status).toBe(400);
  });

  it("categoryに空のカンマ要素を含む：400を返す", async () => {
    await setupManagerWithMembers(["member-a"]);

    const response = await call("?category=a,,b");

    expect(response.status).toBe(400);
  });

  // --- 並び順 ---
  it("複数候補がmessage_date DESCで返る", async () => {
    await setupManagerWithMembers(["member-a"]);
    await insertVisibleCandidate({ messageId: "m1", messageDate: "2026-01-01T00:00:00Z" });
    await insertVisibleCandidate({ messageId: "m2", messageDate: "2026-06-01T00:00:00Z" });
    await insertVisibleCandidate({ messageId: "m3", messageDate: "2026-03-01T00:00:00Z" });

    const response = await call("");
    const body = await response.json();

    expect(body.candidates.map((c: { messageDate: string }) => c.messageDate)).toEqual([
      "2026-06-01T00:00:00Z",
      "2026-03-01T00:00:00Z",
      "2026-01-01T00:00:00Z",
    ]);
  });

  // --- deleted_at除外との併用 ---
  it("絞込指定時も、deleted_at設定済み候補は除外される", async () => {
    await setupManagerWithMembers(["member-a"]);
    const candidateId = await insertVisibleCandidate({ actorUserId: "member-a", messageId: "m1" });
    const candidateRepo = await getSharedCandidateRepo();
    await candidateRepo.softDeleteByActorUserId("member-a", "2026-08-10T00:00:00Z");
    void candidateId;

    const response = await call("?actorUserId=member-a");
    const body = await response.json();

    expect(body.candidates).toEqual([]);
  });
});
