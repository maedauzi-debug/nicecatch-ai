import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  InMemoryCandidateRepository,
  AzureSqlCandidateRepository,
} from "../src/repositories/candidateRepository";
import type { CandidateEnrichment } from "../src/repositories/candidateRepository";
import type { CandidateSeed } from "../src/lib/candidateExtraction";
import { filterForManager } from "../src/lib/visibilityFilter";

import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;
function makeSeed(overrides: Partial<CandidateSeed> = {}): CandidateSeed {
  return {
    connectionId: CONN,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorUserId: "u1",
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

function makeEnrichment(overrides: Partial<CandidateEnrichment> = {}): CandidateEnrichment {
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

describe("InMemoryCandidateRepository.insertSeed", () => {
  let repo: InMemoryCandidateRepository;
  beforeEach(() => {
    repo = new InMemoryCandidateRepository();
  });

  it("新規挿入は inserted=true とcandidateIdを返す", async () => {
    const result = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    expect(result.inserted).toBe(true);
    expect(result.candidateId).toBeGreaterThan(0);
  });

  it("挿入直後、status=pending_self_reviewで登録される", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const record = await repo.findById(candidateId);
    expect(record?.status).toBe("pending_self_review");
  });

  it("重要：AI分析結果（enrichment）が必ず伴って登録される（空欄で本人に見えることを防ぐ）", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed(),
      makeEnrichment({ actionDetail: "障害調査を迅速に実施した" }),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const record = await repo.findById(candidateId);
    expect(record?.actionDetail).toBe("障害調査を迅速に実施した");
  });

  it("重要（FR-106）：同一の冪等キー（messageId+actorUserId+signalType）は重複挿入されない", async () => {
    const seed = makeSeed();
    const first = await repo.insertSeed(
      seed,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const second = await repo.insertSeed(
      seed,
      makeEnrichment(),
      "2026-08-01T02:05:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    ); // バッチ再実行を想定

    expect(second.inserted).toBe(false);
    expect(second.candidateId).toBe(first.candidateId);
    expect(await repo.findAll()).toHaveLength(1); // レコードが2件にならないこと
  });

  it("同一メッセージでもactorUserIdが違えば別レコードとして挿入される（1メッセージ複数対象者）", async () => {
    await repo.insertSeed(
      makeSeed({ actorUserId: "u1" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await repo.insertSeed(
      makeSeed({ actorUserId: "u3" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    expect(await repo.findAll()).toHaveLength(2);
  });

  it("同一メッセージでもsignalTypeが違えば別レコードとして挿入される", async () => {
    await repo.insertSeed(
      makeSeed({ signalType: "reaction" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await repo.insertSeed(
      makeSeed({ signalType: "mention" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    expect(await repo.findAll()).toHaveLength(2);
  });
});

describe("InMemoryCandidateRepository.insertSeed（冪等性境界のchannel単位化）", () => {
  let repo: InMemoryCandidateRepository;
  beforeEach(() => {
    repo = new InMemoryCandidateRepository();
  });

  it("1. 同一channel + 同一messageId（actorUserId・signalTypeも同一）→ 重複としてスキップされる", async () => {
    const seed = makeSeed({ channelId: "chan-A", messageId: "msg-1" });
    const first = await repo.insertSeed(
      seed,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const second = await repo.insertSeed(
      seed,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(false);
    expect(second.candidateId).toBe(first.candidateId);
  });

  it("2. 別channel + 同一messageId（actorUserId・signalTypeも同一）→ 別candidateとして登録される（Graph公式仕様：message_idはchannel単位でのみ一意）", async () => {
    const seedA = makeSeed({ channelId: "chan-A", messageId: "msg-1" });
    const seedB = makeSeed({ channelId: "chan-B", messageId: "msg-1" });

    const resultA = await repo.insertSeed(
      seedA,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const resultB = await repo.insertSeed(
      seedB,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(resultA.inserted).toBe(true);
    expect(resultB.inserted).toBe(true);
    expect(resultB.candidateId).not.toBe(resultA.candidateId);
  });

  it("3. 同一channel + 同一messageId + actorUserId違い → 別candidateとして登録される（既存仕様通り）", async () => {
    const seedA = makeSeed({ channelId: "chan-A", messageId: "msg-1", actorUserId: "u1" });
    const seedB = makeSeed({ channelId: "chan-A", messageId: "msg-1", actorUserId: "u2" });

    const resultA = await repo.insertSeed(
      seedA,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const resultB = await repo.insertSeed(
      seedB,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(resultA.inserted).toBe(true);
    expect(resultB.inserted).toBe(true);
    expect(resultB.candidateId).not.toBe(resultA.candidateId);
  });

  it("4. 同一channel + 同一messageId + signalType違い → 別candidateとして登録される（既存仕様通り）", async () => {
    const seedA = makeSeed({ channelId: "chan-A", messageId: "msg-1", signalType: "reaction" });
    const seedB = makeSeed({ channelId: "chan-A", messageId: "msg-1", signalType: "mention" });

    const resultA = await repo.insertSeed(
      seedA,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const resultB = await repo.insertSeed(
      seedB,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(resultA.inserted).toBe(true);
    expect(resultB.inserted).toBe(true);
    expect(resultB.candidateId).not.toBe(resultA.candidateId);
  });

  it("重要：同一channel・同一messageId・同一actorUserId・同一signalTypeだが、teamIdだけが異なる場合、旧仕様（teamId込み）とは異なり、現仕様では重複として扱われる", async () => {
    // これは新仕様（channel単位）が意図した挙動そのものを明示するテスト。
    // Graph公式仕様：channel_idが一意性の境界であり、team_idは含めない。
    const seedA = makeSeed({ teamId: "team-X", channelId: "chan-A", messageId: "msg-1" });
    const seedB = makeSeed({ teamId: "team-Y", channelId: "chan-A", messageId: "msg-1" });

    const resultA = await repo.insertSeed(
      seedA,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const resultB = await repo.insertSeed(
      seedB,
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(resultA.inserted).toBe(true);
    expect(resultB.inserted).toBe(false);
    expect(resultB.candidateId).toBe(resultA.candidateId);
  });
});

describe("InMemoryCandidateRepository.updateStatus", () => {
  it("存在しないcandidateIdへの更新はエラーを投げる", async () => {
    const repo = new InMemoryCandidateRepository();
    await expect(repo.updateStatus(999, "adopted")).rejects.toThrow();
  });
});

describe("InMemoryCandidateRepository.findPendingSelfReviewPastDeadline", () => {
  let repo: InMemoryCandidateRepository;
  beforeEach(() => {
    repo = new InMemoryCandidateRepository();
  });

  it("期限を過ぎたpending_self_reviewの候補のみを返す", async () => {
    const past = await repo.insertSeed(
      makeSeed({ messageId: "past" }),
      makeEnrichment(),
      "2026-07-28T00:00:00Z",
      "2026-07-31T00:00:00Z", // 期限切れ
      CONN,
    );
    await repo.insertSeed(
      makeSeed({ messageId: "future" }),
      makeEnrichment(),
      "2026-08-01T00:00:00Z",
      "2026-08-10T00:00:00Z", // まだ先
      CONN,
    );

    const result = await repo.findPendingSelfReviewPastDeadline("2026-08-01T12:00:00Z");
    expect(result.map((r) => r.candidateId)).toEqual([past.candidateId]);
  });

  it("重要：hidden_by_selfの候補は、期限を過ぎていても対象に含まれない（自動公開しない）", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageId: "hidden" }),
      makeEnrichment(),
      "2026-07-28T00:00:00Z",
      "2026-07-31T00:00:00Z",
      CONN,
    );
    await repo.updateStatus(candidateId, "hidden_by_self");

    const result = await repo.findPendingSelfReviewPastDeadline("2026-08-01T12:00:00Z");
    expect(result).toHaveLength(0);
  });
});

describe("findVisibleToManager（基本設計書10.4節：hidden_by_selfのRepository層除外）", () => {
  let repo: InMemoryCandidateRepository;
  beforeEach(() => {
    repo = new InMemoryCandidateRepository();
  });

  it("hidden_by_selfの候補が管理者向け取得結果から除外される", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageId: "m-hidden", actorUserId: "u1" }),
      makeEnrichment(),
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await repo.updateStatus(candidateId, "hidden_by_self");

    const result = await repo.findVisibleToManager(["u1"]);
    expect(result.some((c) => c.candidateId === candidateId)).toBe(false);
  });

  it("通常の候補（visible_to_manager）は取得される", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageId: "m-visible", actorUserId: "u1" }),
      makeEnrichment(),
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await repo.updateStatus(candidateId, "visible_to_manager");

    const result = await repo.findVisibleToManager(["u1"]);
    expect(result.some((c) => c.candidateId === candidateId)).toBe(true);
  });

  it("managedUserIdsに含まれない候補者の候補は除外される", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageId: "m-other", actorUserId: "u-other" }),
      makeEnrichment(),
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await repo.updateStatus(candidateId, "visible_to_manager");

    const result = await repo.findVisibleToManager(["u1"]);
    expect(result.some((c) => c.candidateId === candidateId)).toBe(false);
  });

  it("重要：既存のfilterForManagerと同じ結果になる（ロジックの二重実装がないことの確認）", async () => {
    const targets = [
      { messageId: "s1", actorUserId: "u1", status: "pending_self_review" as const },
      { messageId: "s2", actorUserId: "u1", status: "hidden_by_self" as const },
      { messageId: "s3", actorUserId: "u1", status: "visible_to_manager" as const },
      { messageId: "s4", actorUserId: "u1", status: "adopted" as const },
      { messageId: "s5", actorUserId: "u2", status: "visible_to_manager" as const },
    ];
    for (const t of targets) {
      const { candidateId } = await repo.insertSeed(
        makeSeed({ messageId: t.messageId, actorUserId: t.actorUserId }),
        makeEnrichment(),
        "2026-08-02T00:00:00Z",
        "2026-08-05T00:00:00Z",
        CONN,
      );
      await repo.updateStatus(candidateId, t.status);
    }

    const viaRepository = await repo.findVisibleToManager(["u1"]);
    const allRecords = await repo.findAll();
    const viaFilterForManager = filterForManager(allRecords, ["u1"]);

    expect(viaRepository.map((c) => c.candidateId).sort()).toEqual(
      viaFilterForManager.map((c) => c.candidateId).sort(),
    );
  });

  it("件数も除外後の結果に一致する", async () => {
    const targets = [
      { messageId: "c1", actorUserId: "u1", status: "pending_self_review" as const },
      { messageId: "c2", actorUserId: "u1", status: "hidden_by_self" as const },
      { messageId: "c3", actorUserId: "u1", status: "visible_to_manager" as const },
    ];
    for (const t of targets) {
      const { candidateId } = await repo.insertSeed(
        makeSeed({ messageId: t.messageId, actorUserId: t.actorUserId }),
        makeEnrichment(),
        "2026-08-02T00:00:00Z",
        "2026-08-05T00:00:00Z",
        CONN,
      );
      await repo.updateStatus(candidateId, t.status);
    }

    const result = await repo.findVisibleToManager(["u1"]);
    expect(result).toHaveLength(1); // visible_to_managerの1件のみ
  });
});

describe("CandidateRepository.hideByManager（管理者による非表示の永続化）", () => {
  let repo: InMemoryCandidateRepository;

  beforeEach(() => {
    repo = new InMemoryCandidateRepository();
  });

  it("status・hideReasonType・hiddenByが同時に正しく更新される", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );
    await repo.updateStatus(candidateId, "visible_to_manager");

    await repo.hideByManager(candidateId, "誤検出");

    const record = await repo.findById(candidateId);
    expect(record?.status).toBe("hidden_by_manager");
    expect(record?.hideReasonType).toBe("誤検出");
    expect(record?.hiddenBy).toBe("manager");
  });

  it("hideReasonNoteを指定した場合、保存される", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );

    await repo.hideByManager(candidateId, "その他", "テスト用の補足理由");

    const record = await repo.findById(candidateId);
    expect(record?.hideReasonNote).toBe("テスト用の補足理由");
  });

  it("hideReasonNoteを指定しない場合、undefinedのままになる", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );

    await repo.hideByManager(candidateId, "対象外");

    const record = await repo.findById(candidateId);
    expect(record?.hideReasonNote).toBeUndefined();
  });

  it("存在しないcandidateIdの場合、エラーを投げる（updateStatusと同じ既存の挙動）", async () => {
    await expect(repo.hideByManager(9999, "誤検出")).rejects.toThrow();
  });
});

describe("AzureSqlCandidateRepository（実DB接続なし・SQL呼び出しロジックの検証のみ、6メソッド対象）", () => {
  function makeMockPool(
    mainResult: { recordset: unknown[] },
    counterpartResult: { recordset: unknown[] } = { recordset: [] },
  ) {
    const inputCalls: { name: string; value: unknown }[] = [];
    const allQueryTexts: string[] = [];
    let callCount = 0;
    const request = {
      input: vi.fn((name: string, _type: unknown, value: unknown) => {
        inputCalls.push({ name, value });
        return request;
      }),
      query: vi.fn(async (text: string) => {
        allQueryTexts.push(text);
        callCount += 1;
        // counterpartUserIds取得用の追加クエリかどうかをSQL文で判別する
        if (text.includes("T_CANDIDATE_COUNTERPART")) return counterpartResult;
        return mainResult;
      }),
    };
    const pool = { request: vi.fn(() => request) };
    return {
      pool,
      inputCalls,
      // 複数クエリが実行される場合があるため、「メインクエリ（T_CANDIDATE本体への
      // クエリ）」だけを取り出す。counterpartUserIds取得の追加クエリと混同しないため。
      getMainQueryText: () =>
        allQueryTexts.find((t) => !t.includes("T_CANDIDATE_COUNTERPART")) ?? "",
      getCallCount: () => callCount,
    };
  }

  function makeCandidateRow(overrides: Record<string, unknown> = {}) {
    return {
      candidate_id: 1,
      team_id: "team-1",
      channel_id: "chan-1",
      message_id: "msg-1",
      signal_type: "reaction",
      actor_user_id: "u1",
      message_date: new Date("2026-08-01T09:00:00Z"),
      detected_at: new Date("2026-08-02T00:00:00Z"),
      action_detail: "テスト行動",
      summary: "テスト要約",
      evidence_text: "テスト根拠",
      categories: JSON.stringify(["問題解決"]),
      confidence: "high",
      knowledge_candidate: false,
      suggested_questions: JSON.stringify(["質問1"]),
      status: "pending_self_review",
      self_review_deadline: new Date("2026-08-05T00:00:00Z"),
      self_use_flag: false,
      hide_reason_type: null,
      hide_reason_note: null,
      hidden_by: null,
      deleted_at: null,
      ...overrides,
    };
  }

  it("findById：候補が存在する場合、正しくCandidateRecordへ変換される（categories/suggestedQuestionsのJSON変換・counterpartUserIds取得を含む）", async () => {
    const { pool } = makeMockPool(
      { recordset: [makeCandidateRow()] },
      { recordset: [{ user_id: "u2" }, { user_id: "u3" }] },
    );
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findById(1);

    expect(result?.candidateId).toBe(1);
    expect(result?.categories).toEqual(["問題解決"]);
    expect(result?.suggestedQuestions).toEqual(["質問1"]);
    expect(result?.counterpartUserIds).toEqual(["u2", "u3"]);
    expect(result?.status).toBe("pending_self_review");
  });

  it("findById：候補が存在しない場合、undefinedを返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findById(999);

    expect(result).toBeUndefined();
  });

  it("findAll：全件をCandidateRecordの配列へ変換する", async () => {
    const { pool } = makeMockPool({
      recordset: [makeCandidateRow({ candidate_id: 1 }), makeCandidateRow({ candidate_id: 2 })],
    });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findAll();

    expect(result).toHaveLength(2);
    expect(result.map((r) => r.candidateId)).toEqual([1, 2]);
  });

  it("updateStatus：candidateIdとstatusが正しくパラメータ化される", async () => {
    const { pool, inputCalls, getMainQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.updateStatus(5, "adopted");

    expect(getMainQueryText()).toContain("UPDATE T_CANDIDATE");
    expect(getMainQueryText()).toContain("SET status = @status");
    expect(inputCalls).toEqual(
      expect.arrayContaining([
        { name: "candidateId", value: 5 },
        { name: "status", value: "adopted" },
      ]),
    );
  });

  it("findPendingSelfReviewPastDeadline：status='pending_self_review'かつ期限比較の条件を含む", async () => {
    const { pool, getMainQueryText } = makeMockPool({ recordset: [makeCandidateRow()] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.findPendingSelfReviewPastDeadline("2026-08-10T00:00:00Z");

    expect(getMainQueryText()).toContain("status = 'pending_self_review'");
    expect(getMainQueryText()).toContain("self_review_deadline <=");
  });

  it("findByActorUserId：actorUserIdで正しくフィルタする", async () => {
    const { pool, inputCalls, getMainQueryText } = makeMockPool({
      recordset: [makeCandidateRow({ actor_user_id: "u1" })],
    });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findByActorUserId("u1");

    expect(getMainQueryText()).toContain("actor_user_id = @actorUserId");
    expect(inputCalls).toEqual(expect.arrayContaining([{ name: "actorUserId", value: "u1" }]));
    expect(result).toHaveLength(1);
  });

  it("hideByManager：status・hideReasonType・hideReasonNote・hiddenByが同時に正しく更新される", async () => {
    const { pool, inputCalls, getMainQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.hideByManager(3, "誤検出", "補足メモ");

    expect(getMainQueryText()).toContain("status = 'hidden_by_manager'");
    expect(getMainQueryText()).toContain("hidden_by = 'manager'");
    expect(inputCalls).toEqual(
      expect.arrayContaining([
        { name: "candidateId", value: 3 },
        { name: "hideReasonType", value: "誤検出" },
        { name: "hideReasonNote", value: "補足メモ" },
      ]),
    );
  });

  it("hideByManager：hideReasonNote省略時、nullとして渡す", async () => {
    const { pool, inputCalls } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.hideByManager(3, "対象外");

    expect(inputCalls).toEqual(expect.arrayContaining([{ name: "hideReasonNote", value: null }]));
  });
});

describe("AzureSqlCandidateRepository.findVisibleToManager", () => {
  function makeMockPool(
    mainResult: { recordset: unknown[] },
    counterpartResult: { recordset: unknown[] } = { recordset: [] },
  ) {
    const inputCalls: { name: string; value: unknown }[] = [];
    const allQueryTexts: string[] = [];
    const request = {
      input: vi.fn((name: string, _type: unknown, value: unknown) => {
        inputCalls.push({ name, value });
        return request;
      }),
      query: vi.fn(async (text: string) => {
        allQueryTexts.push(text);
        if (text.includes("T_CANDIDATE_COUNTERPART")) return counterpartResult;
        return mainResult;
      }),
    };
    const pool = { request: vi.fn(() => request) };
    return {
      pool,
      inputCalls,
      getMainQueryText: () =>
        allQueryTexts.find((t) => !t.includes("T_CANDIDATE_COUNTERPART")) ?? "",
      getRequestCallCount: () => (pool.request as ReturnType<typeof vi.fn>).mock.calls.length,
    };
  }

  function makeCandidateRow(overrides: Record<string, unknown> = {}) {
    return {
      candidate_id: 1,
      team_id: "team-1",
      channel_id: "chan-1",
      message_id: "msg-1",
      signal_type: "reaction",
      actor_user_id: "member-1",
      message_date: new Date("2026-08-01T09:00:00Z"),
      detected_at: new Date("2026-08-02T00:00:00Z"),
      action_detail: "テスト行動",
      summary: "テスト要約",
      evidence_text: "テスト根拠",
      categories: JSON.stringify(["問題解決"]),
      confidence: "high",
      knowledge_candidate: false,
      suggested_questions: JSON.stringify(["質問1"]),
      status: "visible_to_manager",
      self_review_deadline: new Date("2026-08-05T00:00:00Z"),
      self_use_flag: false,
      hide_reason_type: null,
      hide_reason_note: null,
      hidden_by: null,
      deleted_at: null,
      ...overrides,
    };
  }

  it("1. 正常系：対象候補が取得できる", async () => {
    const { pool } = makeMockPool({ recordset: [makeCandidateRow()] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findVisibleToManager(["member-1"]);

    expect(result).toHaveLength(1);
    expect(result[0]?.actorUserId).toBe("member-1");
  });

  it("2. 複数候補：複数のmanagedUserIdsに対応する複数候補を取得できる", async () => {
    const { pool } = makeMockPool({
      recordset: [
        makeCandidateRow({ candidate_id: 1, actor_user_id: "member-1" }),
        makeCandidateRow({ candidate_id: 2, actor_user_id: "member-2" }),
      ],
    });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findVisibleToManager(["member-1", "member-2"]);

    expect(result).toHaveLength(2);
  });

  it("3. 該当候補0件の場合、空配列を返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findVisibleToManager(["member-1"]);

    expect(result).toEqual([]);
  });

  it("4. member ID配列が複数の場合、動的に生成されたプレースホルダがすべてIN句に含まれる", async () => {
    const { pool, inputCalls, getMainQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.findVisibleToManager(["member-1", "member-2", "member-3"]);

    expect(getMainQueryText()).toContain("IN (@managedUserId0, @managedUserId1, @managedUserId2)");
    expect(inputCalls).toEqual(
      expect.arrayContaining([
        { name: "managedUserId0", value: "member-1" },
        { name: "managedUserId1", value: "member-2" },
        { name: "managedUserId2", value: "member-3" },
      ]),
    );
  });

  it("5. 空配列の場合、クエリを実行せず即座に空配列を返す（InMemory実装と同じ挙動）", async () => {
    const { pool, getRequestCallCount } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findVisibleToManager([]);

    expect(result).toEqual([]);
    expect(getRequestCallCount()).toBe(0); // クエリ自体が発行されていないことの確認
  });

  it("6. status可視性条件：pending_self_review・hidden_by_selfの除外条件がSQLに含まれる", async () => {
    const { pool, getMainQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.findVisibleToManager(["member-1"]);

    expect(getMainQueryText()).toContain("status NOT IN ('pending_self_review', 'hidden_by_self')");
  });

  it("7. counterpartUserIdsが正しく復元される", async () => {
    const { pool } = makeMockPool(
      { recordset: [makeCandidateRow()] },
      { recordset: [{ user_id: "u9" }] },
    );
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findVisibleToManager(["member-1"]);

    expect(result[0]?.counterpartUserIds).toEqual(["u9"]);
  });

  it("8. categoriesが正しくJSON復元される", async () => {
    const { pool } = makeMockPool({
      recordset: [makeCandidateRow({ categories: JSON.stringify(["支援・フォロー", "レビュー"]) })],
    });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findVisibleToManager(["member-1"]);

    expect(result[0]?.categories).toEqual(["支援・フォロー", "レビュー"]);
  });

  it("9. suggestedQuestionsが正しくJSON復元される", async () => {
    const { pool } = makeMockPool({
      recordset: [makeCandidateRow({ suggested_questions: JSON.stringify(["Q1", "Q2"]) })],
    });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.findVisibleToManager(["member-1"]);

    expect(result[0]?.suggestedQuestions).toEqual(["Q1", "Q2"]);
  });

  it("10. SQLパラメータが安全に設定されている（値はinput経由のみ、クエリ文字列に生値が直接連結されていない）", async () => {
    const { pool, inputCalls, getMainQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);
    const maliciousId = "member-1'; DROP TABLE T_CANDIDATE; --";

    await repo.findVisibleToManager([maliciousId]);

    // クエリ文字列自体には、プレースホルダ名（@managedUserId0）のみが含まれ、
    // 実際の値（悪意ある文字列を含む）はクエリ文字列中に一切現れないことを確認する。
    expect(getMainQueryText()).not.toContain(maliciousId);
    expect(getMainQueryText()).toContain("@managedUserId0");
    expect(inputCalls).toEqual(
      expect.arrayContaining([{ name: "managedUserId0", value: maliciousId }]),
    );
  });

  it("11. SQL文字列への直接値連結がない（プレースホルダのみで構成されている）", async () => {
    const { pool, getMainQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.findVisibleToManager(["member-1", "member-2"]);

    // IN句の中身がプレースホルダ名の列挙のみであることを確認（実値が直接含まれない）
    const inClauseMatch = getMainQueryText().match(/IN \(([^)]*)\)/);
    expect(inClauseMatch?.[1]).toBe("@managedUserId0, @managedUserId1");
  });
});

describe("AzureSqlCandidateRepository.insertSeed", () => {
  /**
   * 複数種類のクエリ（存在確認SELECT・INSERT・counterpart INSERT・競合時の再SELECT）を
   * 順番に検証できるよう、呼び出し順にレスポンスを返すモック。
   */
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

  it("正常系：新規の場合、事前SELECTで0件→INSERTしてinserted=trueを返す", async () => {
    const { pool, queryTexts } = makeMockPool([
      async () => ({ recordset: [] }), // 事前SELECT：既存なし
      async () => ({ recordset: [{ candidate_id: 42 }] }), // INSERT（OUTPUT）
      async () => ({ recordset: [] }), // counterpart INSERT（makeSeedの既定値は1件）
    ]);
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(result).toEqual({ candidateId: 42, inserted: true });
    expect(queryTexts[0]).toContain("SELECT candidate_id FROM T_CANDIDATE");
    expect(queryTexts[1]).toContain("INSERT INTO T_CANDIDATE");
  });

  it("冪等性キーが既に存在する場合：INSERTせず既存candidateIdをinserted=falseで返す", async () => {
    const { pool, queryTexts } = makeMockPool([
      async () => ({ recordset: [{ candidate_id: 7 }] }), // 事前SELECT：既存あり
    ]);
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(result).toEqual({ candidateId: 7, inserted: false });
    // INSERT文が一切発行されていないことを確認（既存candidateの内容を更新しない）
    expect(queryTexts.some((q) => q.includes("INSERT INTO T_CANDIDATE ("))).toBe(false);
  });

  it("counterpartがある場合：T_CANDIDATE_COUNTERPARTへ登録される", async () => {
    const { pool, queryTexts, inputCallsPerQuery } = makeMockPool([
      async () => ({ recordset: [] }),
      async () => ({ recordset: [{ candidate_id: 10 }] }),
      async () => ({ recordset: [] }), // counterpart INSERT
    ]);
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.insertSeed(
      makeSeed({ counterpartUserIds: ["u9"] }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(queryTexts[2]).toContain("INSERT INTO T_CANDIDATE_COUNTERPART");
    expect(inputCallsPerQuery[2]).toEqual(
      expect.arrayContaining([
        { name: "candidateId", value: 10 },
        { name: "userId", value: "u9" },
      ]),
    );
  });

  it("counterpartが複数ある場合：全件登録される", async () => {
    const { pool, queryTexts } = makeMockPool([
      async () => ({ recordset: [] }),
      async () => ({ recordset: [{ candidate_id: 11 }] }),
      async () => ({ recordset: [] }),
      async () => ({ recordset: [] }),
    ]);
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.insertSeed(
      makeSeed({ counterpartUserIds: ["u1", "u2"] }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const counterpartInserts = queryTexts.filter((q) => q.includes("T_CANDIDATE_COUNTERPART"));
    expect(counterpartInserts).toHaveLength(2);
  });

  it("counterpartが空の場合：T_CANDIDATE_COUNTERPARTへのINSERTは発行されない", async () => {
    const { pool, queryTexts } = makeMockPool([
      async () => ({ recordset: [] }),
      async () => ({ recordset: [{ candidate_id: 12 }] }),
    ]);
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.insertSeed(
      makeSeed({ counterpartUserIds: [] }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(queryTexts.some((q) => q.includes("T_CANDIDATE_COUNTERPART"))).toBe(false);
  });

  it("境界：channelIdが異なる場合、誤って重複扱いされない（事前SELECTがchannel_idも条件に含む）", async () => {
    const { pool, inputCallsPerQuery } = makeMockPool([
      async () => ({ recordset: [] }),
      async () => ({ recordset: [{ candidate_id: 20 }] }),
      async () => ({ recordset: [] }), // counterpart INSERT
    ]);
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.insertSeed(
      makeSeed({ channelId: "chan-specific" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(inputCallsPerQuery[0]).toEqual(
      expect.arrayContaining([{ name: "channelId", value: "chan-specific" }]),
    );
  });

  it("SQL：パラメータが全てinput経由であり、SQLインジェクション文字列を入力しても安全", async () => {
    const malicious = "chan'; DROP TABLE T_CANDIDATE; --";
    const { pool, queryTexts, inputCallsPerQuery } = makeMockPool([
      async () => ({ recordset: [] }),
      async () => ({ recordset: [{ candidate_id: 30 }] }),
      async () => ({ recordset: [] }), // counterpart INSERT
    ]);
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await repo.insertSeed(
      makeSeed({ channelId: malicious }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(queryTexts.every((q) => !q.includes(malicious))).toBe(true);
    expect(inputCallsPerQuery[0]).toEqual(
      expect.arrayContaining([{ name: "channelId", value: malicious }]),
    );
  });

  it("並行実行競合：事前SELECT後にUNIQUE制約違反（2627）が発生した場合、既存を再取得してinserted=falseを返す", async () => {
    const { pool } = makeMockPool([
      async () => ({ recordset: [] }), // 事前SELECT：この時点ではまだ存在しない
      async () => {
        const err = new Error("Violation of UNIQUE KEY constraint") as Error & { number: number };
        err.number = 2627;
        throw err;
      }, // INSERT：他リクエストが先に登録済みで競合
      async () => ({ recordset: [{ candidate_id: 55 }] }), // 競合後の再SELECT：既存を検出
    ]);
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    expect(result).toEqual({ candidateId: 55, inserted: false });
  });

  it("エラー：UNIQUE制約違反以外の想定外エラーは握りつぶさず、そのまま伝播させる", async () => {
    const { pool } = makeMockPool([
      async () => ({ recordset: [] }),
      async () => {
        throw new Error("接続タイムアウト等の想定外エラー");
      },
    ]);
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    await expect(
      repo.insertSeed(
        makeSeed(),
        makeEnrichment(),
        "2026-08-01T02:00:00Z",
        "2026-08-04T00:00:00Z",
        CONN,
      ),
    ).rejects.toThrow("接続タイムアウト等の想定外エラー");
  });
});

describe("InMemoryCandidateRepository.softDeleteByActorUserId（JOB-07）", () => {
  let repo: InMemoryCandidateRepository;

  beforeEach(() => {
    repo = new InMemoryCandidateRepository();
  });

  it("actorUserId一致かつdeletedAt未設定の候補が論理削除される", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ actorUserId: "u1" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const result = await repo.softDeleteByActorUserId("u1", "2026-08-10T01:00:00Z");

    expect(result).toEqual([candidateId]);
    const record = await repo.findById(candidateId);
    expect(record?.deletedAt).toBe("2026-08-10T01:00:00Z");
  });

  it("statusは変更されない（人間決定）", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ actorUserId: "u1" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await repo.updateStatus(candidateId, "visible_to_manager");

    await repo.softDeleteByActorUserId("u1", "2026-08-10T01:00:00Z");

    const record = await repo.findById(candidateId);
    expect(record?.status).toBe("visible_to_manager");
  });

  it("actorUserIdが一致しない候補は対象外", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ actorUserId: "u2" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const result = await repo.softDeleteByActorUserId("u1", "2026-08-10T01:00:00Z");

    expect(result).toEqual([]);
    const record = await repo.findById(candidateId);
    expect(record?.deletedAt).toBeUndefined();
  });

  it("counterpartUserIdsに一致するだけでは対象にならない（actorUserId一致のみが条件）", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ actorUserId: "u2", counterpartUserIds: ["u1"] }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const result = await repo.softDeleteByActorUserId("u1", "2026-08-10T01:00:00Z");

    expect(result).toEqual([]);
    const record = await repo.findById(candidateId);
    expect(record?.deletedAt).toBeUndefined();
  });

  it("既にdeletedAtが設定済みの候補は対象外（人間決定）", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ actorUserId: "u1" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await repo.softDeleteByActorUserId("u1", "2026-08-05T01:00:00Z");

    const result = await repo.softDeleteByActorUserId("u1", "2026-08-10T01:00:00Z");

    expect(result).toEqual([]);
    const record = await repo.findById(candidateId);
    expect(record?.deletedAt).toBe("2026-08-05T01:00:00Z"); // 上書きされない
  });

  it("該当候補がない場合、空配列を返す", async () => {
    const result = await repo.softDeleteByActorUserId("u-none", "2026-08-10T01:00:00Z");

    expect(result).toEqual([]);
  });

  it("複数の対象候補がある場合、全件が論理削除される", async () => {
    const s1 = await repo.insertSeed(
      makeSeed({ actorUserId: "u1", messageId: "m1" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    const s2 = await repo.insertSeed(
      makeSeed({ actorUserId: "u1", messageId: "m2" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const result = await repo.softDeleteByActorUserId("u1", "2026-08-10T01:00:00Z");

    expect(result).toHaveLength(2);
    expect(result).toEqual(expect.arrayContaining([s1.candidateId, s2.candidateId]));
  });
});

describe("AzureSqlCandidateRepository.softDeleteByActorUserId（実DB接続なし・SQL呼び出しロジックの検証のみ）", () => {
  function makeMockPool(queryResult: { recordset: unknown[] }) {
    const inputCalls: { name: string; value: unknown }[] = [];
    let queryText = "";
    const request = {
      input: vi.fn((name: string, _type: unknown, value: unknown) => {
        inputCalls.push({ name, value });
        return request;
      }),
      query: vi.fn(async (text: string) => {
        queryText = text;
        return queryResult;
      }),
    };
    const pool = { request: vi.fn(() => request) };
    return { pool, inputCalls, getQueryText: () => queryText };
  }

  it("actor_user_id一致 かつ deleted_at IS NULL の条件でUPDATEし、statusを変更しない", async () => {
    const { pool, inputCalls, getQueryText } = makeMockPool({
      recordset: [{ candidate_id: 1 }, { candidate_id: 2 }],
    });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.softDeleteByActorUserId("u1", "2026-08-10T01:00:00Z");

    expect(getQueryText()).toContain("UPDATE T_CANDIDATE SET deleted_at = @deletedAt");
    expect(getQueryText()).toContain("WHERE actor_user_id = @actorUserId AND deleted_at IS NULL");
    expect(getQueryText()).not.toContain("status");
    expect(inputCalls).toEqual(
      expect.arrayContaining([
        { name: "actorUserId", value: "u1" },
        { name: "deletedAt", value: new Date("2026-08-10T01:00:00Z") },
      ]),
    );
    expect(result).toEqual([1, 2]);
  });

  it("該当なしの場合、空配列を返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.softDeleteByActorUserId("u-none", "2026-08-10T01:00:00Z");

    expect(result).toEqual([]);
  });
});

describe("InMemoryCandidateRepository.deleteByMessageDateBefore（JOB-08経路①）", () => {
  let repo: InMemoryCandidateRepository;

  beforeEach(() => {
    repo = new InMemoryCandidateRepository();
  });

  it("1. 経路①対象：message_dateが基準日以前、deletedAt未設定の候補が削除される", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageDate: "2026-05-01T00:00:00Z" }),
      makeEnrichment(),
      "2026-05-01T02:00:00Z",
      "2026-05-04T00:00:00Z",
      CONN,
    );

    const result = await repo.deleteByMessageDateBefore("2026-08-01T00:00:00Z");

    expect(result).toEqual([candidateId]);
    expect(await repo.findById(candidateId)).toBeUndefined();
  });

  it("2. 経路①対象外：message_dateが基準日より新しい候補は削除されない", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageDate: "2026-08-15T00:00:00Z" }),
      makeEnrichment(),
      "2026-08-15T02:00:00Z",
      "2026-08-18T00:00:00Z",
      CONN,
    );

    const result = await repo.deleteByMessageDateBefore("2026-08-01T00:00:00Z");

    expect(result).toEqual([]);
    expect(await repo.findById(candidateId)).toBeDefined();
  });

  it("3. 90日ちょうど：基準日と同時刻のmessage_dateは削除対象（以上）", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageDate: "2026-08-01T00:00:00Z" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const result = await repo.deleteByMessageDateBefore("2026-08-01T00:00:00Z");

    expect(result).toEqual([candidateId]);
  });

  it("4. 90日未満：基準日の1秒後のmessage_dateは削除対象外", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed({ messageDate: "2026-08-01T00:00:01Z" }),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const result = await repo.deleteByMessageDateBefore("2026-08-01T00:00:00Z");

    expect(result).toEqual([]);
    expect(await repo.findById(candidateId)).toBeDefined();
  });

  it("9. deletedAt設定済みの候補は、message_date条件を満たしても経路①の対象外", async () => {
    await repo.insertSeed(
      makeSeed({ messageDate: "2026-05-01T00:00:00Z" }),
      makeEnrichment(),
      "2026-05-01T02:00:00Z",
      "2026-05-04T00:00:00Z",
      CONN,
    );
    await repo.softDeleteByActorUserId("u1", "2026-07-01T00:00:00Z");

    const result = await repo.deleteByMessageDateBefore("2026-08-01T00:00:00Z");

    expect(result).toEqual([]); // 経路③の対象であり、経路①からは除外される
  });

  it("15. 複数候補：条件を満たす全候補が削除される", async () => {
    const s1 = await repo.insertSeed(
      makeSeed({ messageDate: "2026-05-01T00:00:00Z", messageId: "m1" }),
      makeEnrichment(),
      "2026-05-01T02:00:00Z",
      "2026-05-04T00:00:00Z",
      CONN,
    );
    const s2 = await repo.insertSeed(
      makeSeed({ messageDate: "2026-05-02T00:00:00Z", messageId: "m2" }),
      makeEnrichment(),
      "2026-05-02T02:00:00Z",
      "2026-05-05T00:00:00Z",
      CONN,
    );

    const result = await repo.deleteByMessageDateBefore("2026-08-01T00:00:00Z");

    expect(result).toHaveLength(2);
    expect(result).toEqual(expect.arrayContaining([s1.candidateId, s2.candidateId]));
  });
});

describe("InMemoryCandidateRepository.deleteByDeletedAtBefore（JOB-08経路③）", () => {
  let repo: InMemoryCandidateRepository;

  beforeEach(() => {
    repo = new InMemoryCandidateRepository();
  });

  it("5. 経路③対象：deletedAtが基準日以前の候補が削除される", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await repo.softDeleteByActorUserId("u1", "2026-05-01T00:00:00Z");

    const result = await repo.deleteByDeletedAtBefore("2026-08-01T00:00:00Z");

    expect(result).toEqual([candidateId]);
    expect(await repo.findById(candidateId)).toBeUndefined();
  });

  it("6. 経路③対象外：deletedAtが基準日より新しい候補は削除されない", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await repo.softDeleteByActorUserId("u1", "2026-08-15T00:00:00Z");

    const result = await repo.deleteByDeletedAtBefore("2026-08-01T00:00:00Z");

    expect(result).toEqual([]);
    expect(await repo.findById(candidateId)).toBeDefined();
  });

  it("7. 30日ちょうど：基準日と同時刻のdeletedAtは削除対象（以上）", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await repo.softDeleteByActorUserId("u1", "2026-08-01T00:00:00Z");

    const result = await repo.deleteByDeletedAtBefore("2026-08-01T00:00:00Z");

    expect(result).toEqual([candidateId]);
  });

  it("8. 30日未満：基準日の1秒後のdeletedAtは削除対象外", async () => {
    await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await repo.softDeleteByActorUserId("u1", "2026-08-01T00:00:01Z");

    const result = await repo.deleteByDeletedAtBefore("2026-08-01T00:00:00Z");

    expect(result).toEqual([]);
  });

  it("9. deletedAt未設定（NULL）の候補は経路③の対象外", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );

    const result = await repo.deleteByDeletedAtBefore("2026-08-01T00:00:00Z");

    expect(result).toEqual([]);
    expect(await repo.findById(candidateId)).toBeDefined();
  });

  it("14. 再実行：一度削除された候補は再度対象にならない（冪等性）", async () => {
    const { candidateId } = await repo.insertSeed(
      makeSeed(),
      makeEnrichment(),
      "2026-08-01T02:00:00Z",
      "2026-08-04T00:00:00Z",
      CONN,
    );
    await repo.softDeleteByActorUserId("u1", "2026-05-01T00:00:00Z");

    const first = await repo.deleteByDeletedAtBefore("2026-08-01T00:00:00Z");
    const second = await repo.deleteByDeletedAtBefore("2026-08-01T00:00:00Z");

    expect(first).toEqual([candidateId]);
    expect(second).toEqual([]); // 既に削除済みのため対象なし
  });
});

describe("AzureSqlCandidateRepository.deleteByMessageDateBefore / deleteByDeletedAtBefore（実DB接続なし）", () => {
  function makeMockPool(queryResult: { recordset: unknown[] }) {
    const inputCalls: { name: string; value: unknown }[] = [];
    let queryText = "";
    const request = {
      input: vi.fn((name: string, _type: unknown, value: unknown) => {
        inputCalls.push({ name, value });
        return request;
      }),
      query: vi.fn(async (text: string) => {
        queryText = text;
        return queryResult;
      }),
    };
    const pool = { request: vi.fn(() => request) };
    return { pool, inputCalls, getQueryText: () => queryText };
  }

  it("deleteByMessageDateBefore：message_date <= @before かつ deleted_at IS NULLでDELETEし、パラメータ化されている", async () => {
    const { pool, inputCalls, getQueryText } = makeMockPool({
      recordset: [{ candidate_id: 1 }, { candidate_id: 2 }],
    });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.deleteByMessageDateBefore("2026-08-01T00:00:00Z");

    expect(getQueryText()).toContain("DELETE FROM T_CANDIDATE");
    expect(getQueryText()).toContain("message_date <= @before AND deleted_at IS NULL");
    expect(inputCalls).toEqual(
      expect.arrayContaining([{ name: "before", value: new Date("2026-08-01T00:00:00Z") }]),
    );
    expect(result).toEqual([1, 2]);
  });

  it("deleteByDeletedAtBefore：deleted_at IS NOT NULL かつ deleted_at <= @beforeでDELETEする", async () => {
    const { pool, getQueryText } = makeMockPool({ recordset: [{ candidate_id: 5 }] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    const result = await repo.deleteByDeletedAtBefore("2026-08-01T00:00:00Z");

    expect(getQueryText()).toContain("deleted_at IS NOT NULL AND deleted_at <= @before");
    expect(result).toEqual([5]);
  });

  it("該当なしの場合、空配列を返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlCandidateRepository(async () => pool as never);

    expect(await repo.deleteByMessageDateBefore("2026-08-01T00:00:00Z")).toEqual([]);
    expect(await repo.deleteByDeletedAtBefore("2026-08-01T00:00:00Z")).toEqual([]);
  });
});
