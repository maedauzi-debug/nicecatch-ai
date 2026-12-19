/**
 * 本人候補操作のRoute Handler自動テスト。
 *
 * 対応：FR-606（本人による非表示・解除）・FR-602（振り返りフラグ）・FR-603（本人コメント）。
 * これらは「UIはあるがサーバーへ永続化されていない」ことが確認された必須要件で、
 * API化した。ここでは永続化・本人認可・Connection境界・status遷移を検証する。
 *
 * 【モックの方針】既存のmanagerCandidateOperations.test.tsと同じ形にそろえる。
 * Repositoryはインメモリ実装へ差し替え、Connectionコンテキストはサーバー側で解決済みの
 * 値として与える（Connectionコンテキスト自体の解決・拒否は connectionContext.test.ts・
 * managerConnectionBoundary.test.ts で検証済みのため、ここでは再検証しない）。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type {
  InMemoryConnectionScopedCandidateRepository,
  InMemoryConnectionScopedCandidateCommentRepository,
} from "@/lib/inMemoryManagerRepositories";

/** 本人が属するConnection */
const CONN = "test-connection";
/** 別Connection（境界テスト用） */
const OTHER_CONN = "other-connection";
/** ログイン中の本人のm_user_id（= Entra Object ID） */
const SELF_OID = "self-oid";

// candidateExtraction.tsのCandidateSeed・candidateRepository.tsのCandidateEnrichmentは
// package.jsonのexportsサブパスとして公開されていないため、テストに必要な最小限の
// プロパティだけをinline型として定義する（既存テストと同じ方針）。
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

vi.mock("@/lib/commentRepositories", async () => {
  const { InMemoryConnectionScopedCandidateCommentRepository } =
    await import("@/lib/inMemoryManagerRepositories");
  const commentRepository = new InMemoryConnectionScopedCandidateCommentRepository();
  return {
    getCandidateCommentRepository: () => commentRepository,
    __testCommentRepository: commentRepository,
  };
});

let mockConnectionId: string = CONN;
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
              connectionId: mockConnectionId,
              organizationId: "org-default",
              nicecatchUserId: "user-self",
              mUserId: mockSelfOid,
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

async function getCandidateRepo() {
  const mod = (await import("@/lib/selfRepositories")) as unknown as {
    __testRepositories: { candidateRepository: InMemoryConnectionScopedCandidateRepository };
  };
  return mod.__testRepositories.candidateRepository;
}

/** 候補の保持先（insertSeedの第5引数で候補のConnectionを指定する） */
async function getStore() {
  return (await getCandidateRepo()).store;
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
    actorUserId: SELF_OID,
    actorDisplayName: "検証 本人",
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

/** 候補を1件作成して候補IDを返す（既定では本人CONNの候補） */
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

function post(id: number | string, body?: unknown): [Request, { params: Promise<{ id: string }> }] {
  const init: RequestInit = { method: "POST" };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  return [new Request("http://localhost", init), { params: Promise.resolve({ id: String(id) }) }];
}

beforeEach(async () => {
  // 候補のclear()はIDの採番も初期化するため、テスト間で候補IDが再利用される。
  // コメントは候補とは別に保持しているため、同じタイミングで必ず初期化する
  // （初期化しないと、前のテストのコメントが同じ候補IDに紐づいて見えてしまう）。
  (await getStore()).clear();
  (await getCommentRepo()).clear();
  mockConnectionId = CONN;
  mockSelfOid = SELF_OID;
});

describe("POST /api/self/candidates/[id]/hide（FR-606：本人による非表示）", () => {
  it("正常系：自分の候補をhidden_by_selfへ遷移させ、hidden_by='self'を永続化する", async () => {
    const candidateId = await createCandidate();
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");

    const response = await POST(...post(candidateId));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "hidden_by_self" });

    // 永続化の確認：Routeの戻り値ではなく、Repositoryから読み直した値で検証する。
    const record = await (await getCandidateRepo()).findById(CONN, candidateId);
    expect(record?.status).toBe("hidden_by_self");
    expect(record?.hiddenBy).toBe("self");
  });

  it("hide_reason_type・hide_reason_noteは更新しない（管理者の入力を上書きしない）", async () => {
    const candidateId = await createCandidate();
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");

    await POST(...post(candidateId));

    const record = await (await getCandidateRepo()).findById(CONN, candidateId);
    expect(record?.hideReasonType).toBeUndefined();
    expect(record?.hideReasonNote).toBeUndefined();
  });

  it("adoptedからの非表示：採用済み状態は維持せずhidden_by_selfになる", async () => {
    const candidateId = await createCandidate();
    await (await getCandidateRepo()).updateStatus(CONN, candidateId, "adopted");
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");

    const response = await POST(...post(candidateId));
    expect(response.status).toBe(200);

    const record = await (await getCandidateRepo()).findById(CONN, candidateId);
    expect(record?.status).toBe("hidden_by_self");
  });

  it("visible_to_managerからの非表示：確認期間経過後も本人は非表示にできる", async () => {
    const candidateId = await createCandidate();
    await (await getCandidateRepo()).updateStatus(CONN, candidateId, "visible_to_manager");
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");

    const response = await POST(...post(candidateId));
    expect(response.status).toBe(200);
    expect((await (await getCandidateRepo()).findById(CONN, candidateId))?.status).toBe(
      "hidden_by_self",
    );
  });

  it("hidden_by_managerからの非表示は409で拒否し、状態を変えない", async () => {
    const candidateId = await createCandidate();
    await (await getCandidateRepo()).hideByManager(CONN, candidateId, "誤検出", "理由メモ");
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");

    const response = await POST(...post(candidateId));
    expect(response.status).toBe(409);

    const record = await (await getCandidateRepo()).findById(CONN, candidateId);
    expect(record?.status).toBe("hidden_by_manager");
    expect(record?.hiddenBy).toBe("manager");
    expect(record?.hideReasonType).toBe("誤検出");
  });

  it("他人が対象者の候補：404（存在しないものとして扱う）", async () => {
    const candidateId = await createCandidate({ actorUserId: "other-oid", messageId: "msg-other" });
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");

    const response = await POST(...post(candidateId));
    expect(response.status).toBe(404);
    expect((await (await getCandidateRepo()).findById(CONN, candidateId))?.status).toBe(
      "pending_self_review",
    );
  });

  it("別Connectionの候補：404（Connection境界）", async () => {
    // 候補は別Connectionに作るが、actor_user_idはログイン中の本人と同じ値にする。
    // actorが一致していてもConnectionが違えば操作できないことを確認する。
    const candidateId = await createCandidate({ messageId: "msg-other-conn" }, OTHER_CONN);
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");

    const response = await POST(...post(candidateId));
    expect(response.status).toBe(404);
    expect((await (await getCandidateRepo()).findById(OTHER_CONN, candidateId))?.status).toBe(
      "pending_self_review",
    );
  });

  it("論理削除済み（deleted_at設定済み）の候補：404", async () => {
    const candidateId = await createCandidate();
    await (await getStore()).softDeleteByActorUserId(SELF_OID, "2026-09-01T00:00:00Z");
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");

    const response = await POST(...post(candidateId));
    expect(response.status).toBe(404);
  });

  it("存在しない候補ID：404", async () => {
    await createCandidate();
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");

    const response = await POST(...post("999999"));
    expect(response.status).toBe(404);
  });

  it("未認証：401", async () => {
    const candidateId = await createCandidate();
    mockSelfOid = null;
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");

    const response = await POST(...post(candidateId));
    expect(response.status).toBe(401);
  });

  it("整数でない候補ID：400", async () => {
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");
    const response = await POST(...post("abc"));
    expect(response.status).toBe(400);
  });
});

describe("本人Hide後の永続性（FR-606・FR-408）", () => {
  it("再読込で読み直す経路（findByActorUserId）でもhidden_by_selfが維持される", async () => {
    const candidateId = await createCandidate();
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");
    await POST(...post(candidateId));

    // GET /api/self/candidates が使う取得経路。ページ再読込時にこの値が返る。
    const records = await (await getCandidateRepo()).findByActorUserId(CONN, SELF_OID);
    expect(records).toHaveLength(1);
    expect(records[0]!.status).toBe("hidden_by_self");
    expect(records[0]!.hiddenBy).toBe("self");
  });

  it("JOB-05の対象抽出に含まれない（自動公開でvisible_to_managerへ戻らない）", async () => {
    const candidateId = await createCandidate();
    const { POST } = await import("../app/api/self/candidates/[id]/hide/route");
    await POST(...post(candidateId));

    // JOB-05（runJob05ExpireSelfReviewPeriod）は、repository.
    // findPendingSelfReviewPastDeadlineで対象を抽出してからupdateStatusする。
    // JOB-05本体はfunctionsパッケージのexportsサブパスとして公開されていないため、
    // JOB-05が使う対象抽出そのものを直接呼び、抽出されないことを確認する。
    // Azure SQL実装も同じ条件（WHERE status = 'pending_self_review'）であり、
    // hidden_by_selfは構造的に対象外になる（基本設計書2.2節の注記）。
    const targets = await (
      await getStore()
    ).findPendingSelfReviewPastDeadline("2030-01-01T00:00:00Z");
    expect(targets.map((t) => t.candidateId)).not.toContain(candidateId);
  });
});

describe("POST /api/self/candidates/[id]/unhide（FR-606：本人による解除）", () => {
  it("正常系：hidden_by_selfをvisible_to_managerへ戻し、hidden_byをクリアする", async () => {
    const candidateId = await createCandidate();
    const hideRoute = await import("../app/api/self/candidates/[id]/hide/route");
    await hideRoute.POST(...post(candidateId));

    const { POST } = await import("../app/api/self/candidates/[id]/unhide/route");
    const response = await POST(...post(candidateId));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "visible_to_manager" });

    const record = await (await getCandidateRepo()).findById(CONN, candidateId);
    expect(record?.status).toBe("visible_to_manager");
    expect(record?.hiddenBy).toBeUndefined();
  });

  it("adoptedから非表示にした候補を解除しても、採用済みには戻らない", async () => {
    const candidateId = await createCandidate();
    await (await getCandidateRepo()).updateStatus(CONN, candidateId, "adopted");
    const hideRoute = await import("../app/api/self/candidates/[id]/hide/route");
    await hideRoute.POST(...post(candidateId));

    const { POST } = await import("../app/api/self/candidates/[id]/unhide/route");
    await POST(...post(candidateId));

    expect((await (await getCandidateRepo()).findById(CONN, candidateId))?.status).toBe(
      "visible_to_manager",
    );
  });

  it("pending_self_reviewからの解除は409（本人の「共有可」は今回の対象外）", async () => {
    const candidateId = await createCandidate();
    const { POST } = await import("../app/api/self/candidates/[id]/unhide/route");

    const response = await POST(...post(candidateId));
    expect(response.status).toBe(409);
    expect((await (await getCandidateRepo()).findById(CONN, candidateId))?.status).toBe(
      "pending_self_review",
    );
  });

  it("他人が対象者の候補：404", async () => {
    const candidateId = await createCandidate({ actorUserId: "other-oid", messageId: "msg-other" });
    const { POST } = await import("../app/api/self/candidates/[id]/unhide/route");

    expect((await POST(...post(candidateId))).status).toBe(404);
  });
});

describe("POST /api/self/candidates/[id]/self-use（FR-602：振り返りフラグ）", () => {
  it("正常系：trueを永続化する", async () => {
    const candidateId = await createCandidate();
    const { POST } = await import("../app/api/self/candidates/[id]/self-use/route");

    const response = await POST(...post(candidateId, { selfUseFlag: true }));
    expect(response.status).toBe(200);
    expect((await (await getCandidateRepo()).findById(CONN, candidateId))?.selfUseFlag).toBe(true);
  });

  it("正常系：falseへ戻せる（同じ値の再送でも結果が変わらない）", async () => {
    const candidateId = await createCandidate();
    const { POST } = await import("../app/api/self/candidates/[id]/self-use/route");

    await POST(...post(candidateId, { selfUseFlag: true }));
    await POST(...post(candidateId, { selfUseFlag: false }));
    await POST(...post(candidateId, { selfUseFlag: false }));

    expect((await (await getCandidateRepo()).findById(CONN, candidateId))?.selfUseFlag).toBe(false);
  });

  it("statusは変更しない", async () => {
    const candidateId = await createCandidate();
    const { POST } = await import("../app/api/self/candidates/[id]/self-use/route");

    await POST(...post(candidateId, { selfUseFlag: true }));

    expect((await (await getCandidateRepo()).findById(CONN, candidateId))?.status).toBe(
      "pending_self_review",
    );
  });

  it("他人が対象者の候補：404（かつ値は変わらない）", async () => {
    const candidateId = await createCandidate({ actorUserId: "other-oid", messageId: "msg-other" });
    const { POST } = await import("../app/api/self/candidates/[id]/self-use/route");

    const response = await POST(...post(candidateId, { selfUseFlag: true }));
    expect(response.status).toBe(404);
    expect((await (await getCandidateRepo()).findById(CONN, candidateId))?.selfUseFlag).toBe(false);
  });

  it("別Connectionの候補：404", async () => {
    const candidateId = await createCandidate({ messageId: "msg-other-conn" }, OTHER_CONN);
    const { POST } = await import("../app/api/self/candidates/[id]/self-use/route");

    expect((await POST(...post(candidateId, { selfUseFlag: true }))).status).toBe(404);
  });

  it("selfUseFlagが真偽値でない：400", async () => {
    const candidateId = await createCandidate();
    const { POST } = await import("../app/api/self/candidates/[id]/self-use/route");

    expect((await POST(...post(candidateId, { selfUseFlag: "yes" }))).status).toBe(400);
  });
});

describe("GET/POST /api/self/candidates/[id]/comments（FR-603：本人コメント）", () => {
  it("正常系：コメントを保存し、GETで読み戻せる", async () => {
    const candidateId = await createCandidate();
    const { POST, GET } = await import("../app/api/self/candidates/[id]/comments/route");

    const postRes = await POST(...post(candidateId, { commentText: "自分で振り返ったメモ" }));
    expect(postRes.status).toBe(201);

    const getRes = await GET(...post(candidateId));
    expect(getRes.status).toBe(200);
    const body = (await getRes.json()) as {
      comments: { authorType: string; commentText: string; authorAadObjectId: string }[];
    };
    const mine = body.comments.filter((c) => c.commentText === "自分で振り返ったメモ");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.authorType).toBe("self");
    // author_user_idはクライアントから受け取らず、セッションから解決した本人のIDを使う。
    expect(mine[0]!.authorAadObjectId).toBe(SELF_OID);
  });

  it("前後の空白は落として保存する", async () => {
    const candidateId = await createCandidate({ messageId: "msg-trim" });
    const { POST, GET } = await import("../app/api/self/candidates/[id]/comments/route");

    await POST(...post(candidateId, { commentText: "  余白つき  " }));

    const body = (await (await GET(...post(candidateId))).json()) as {
      comments: { commentText: string }[];
    };
    expect(body.comments.some((c) => c.commentText === "余白つき")).toBe(true);
  });

  it("空文字・空白のみ：400", async () => {
    const candidateId = await createCandidate({ messageId: "msg-empty" });
    const { POST } = await import("../app/api/self/candidates/[id]/comments/route");

    expect((await POST(...post(candidateId, { commentText: "" }))).status).toBe(400);
    expect((await POST(...post(candidateId, { commentText: "   " }))).status).toBe(400);
  });

  it("上限（1000文字）超過：400", async () => {
    const candidateId = await createCandidate({ messageId: "msg-long" });
    const { POST } = await import("../app/api/self/candidates/[id]/comments/route");

    expect((await POST(...post(candidateId, { commentText: "あ".repeat(1001) }))).status).toBe(400);
    expect((await POST(...post(candidateId, { commentText: "い".repeat(1000) }))).status).toBe(201);
  });

  it("他人が対象者の候補：404（保存もされない）", async () => {
    const candidateId = await createCandidate({
      actorUserId: "other-oid",
      messageId: "msg-other-comment",
    });
    const { POST } = await import("../app/api/self/candidates/[id]/comments/route");

    const response = await POST(...post(candidateId, { commentText: "書けてはいけない" }));
    expect(response.status).toBe(404);

    const stored = await (await getCommentRepo()).findByCandidateIds(CONN, [candidateId]);
    expect(stored.get(candidateId)).toBeUndefined();
  });

  it("別Connectionの候補：404", async () => {
    const candidateId = await createCandidate({ messageId: "msg-conn-bbbbbbb" }, OTHER_CONN);
    const { POST } = await import("../app/api/self/candidates/[id]/comments/route");

    expect((await POST(...post(candidateId, { commentText: "境界越え" }))).status).toBe(404);
  });

  it("未認証：401", async () => {
    const candidateId = await createCandidate({ messageId: "msg-unauth-comment" });
    mockSelfOid = null;
    const { POST } = await import("../app/api/self/candidates/[id]/comments/route");

    expect((await POST(...post(candidateId, { commentText: "未認証" }))).status).toBe(401);
  });
});
