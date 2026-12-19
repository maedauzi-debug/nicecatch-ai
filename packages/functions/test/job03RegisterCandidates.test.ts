import { describe, it, expect, beforeEach } from "vitest";
import { registerCandidates } from "../src/jobs/job03RegisterCandidates";
import { InMemoryCandidateRepository } from "../src/repositories/candidateRepository";
import type { CandidateSeed } from "../src/lib/candidateExtraction";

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

describe("registerCandidates（JOB-03：AI分析[スタブ]→登録）", () => {
  let repository: InMemoryCandidateRepository;
  beforeEach(() => {
    repository = new InMemoryCandidateRepository();
  });

  it("種を登録すると、AI分析結果（スタブ値）付きでT_CANDIDATEに登録される", async () => {
    const result = await registerCandidates({
      connectionId: CONN,
      seeds: [makeSeed()],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });

    expect(result.candidatesRegistered).toBe(1);
    const [record] = await repository.findAll();
    expect(record?.actionDetail).toBeTruthy(); // 空欄のまま登録されないこと
    expect(record?.status).toBe("pending_self_review");
  });

  it("重要：登録された候補にactionDetail/summary/categories/confidenceが必ず存在する（空欄で本人に見えることを防ぐ）", async () => {
    await registerCandidates({
      connectionId: CONN,
      seeds: [makeSeed()],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });

    const [record] = await repository.findAll();
    expect(record?.actionDetail).toBeDefined();
    expect(record?.summary).toBeDefined();
    expect(record?.categories).toBeDefined();
    expect(record?.confidence).toBeDefined();
    expect(typeof record?.knowledgeCandidate).toBe("boolean");
  });

  it("スタブ実装であることが分かる文言が含まれる（実データと誤認しないように）", async () => {
    await registerCandidates({
      connectionId: CONN,
      seeds: [makeSeed()],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });
    const [record] = await repository.findAll();
    expect(record?.actionDetail).toContain("AI未接続");
  });

  it("確認期限は暦日3日後の18:00 JSTに設定される（FR-606）", async () => {
    // 深夜バッチ（JST 8/2 11:00 = UTC 02:00）で生成された候補の期限は、
    // 「3日後の同時刻」ではなく「3日後の終業時刻」とする。
    // 詳細な検証は test/dateUtil.test.ts を参照。
    await registerCandidates({
      connectionId: CONN,
      seeds: [makeSeed()],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });
    const [record] = await repository.findAll();
    // 2026-08-05 18:00 JST = 2026-08-05 09:00 UTC
    expect(record?.selfReviewDeadline).toBe("2026-08-05T09:00:00.000Z");
  });

  it("重要（FR-106）：同一の種を2回登録しても重複登録されない", async () => {
    const seed = makeSeed();
    await registerCandidates({
      connectionId: CONN,
      seeds: [seed],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });
    const result2 = await registerCandidates({
      connectionId: CONN,
      seeds: [seed],
      repository,
      detectedAtIso: "2026-08-02T02:10:00Z",
      selfReviewPeriodDays: 3,
    });

    expect(result2.candidatesRegistered).toBe(0);
    expect(result2.duplicatesSkipped).toBe(1);
    expect(await repository.findAll()).toHaveLength(1);
  });

  it("複数の種を一括登録できる", async () => {
    const result = await registerCandidates({
      connectionId: CONN,
      seeds: [
        makeSeed({ messageId: "msg-1" }),
        makeSeed({ messageId: "msg-2" }),
        makeSeed({ messageId: "msg-3" }),
      ],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });
    expect(result.candidatesRegistered).toBe(3);
  });

  it("種が0件でもエラーにならない", async () => {
    const result = await registerCandidates({
      connectionId: CONN,
      seeds: [],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });
    expect(result.candidatesRegistered).toBe(0);
  });

  it("重要：元メッセージにネガティブ表現が含まれる場合、スタブ経由でも出力検証（FR-305）で実際に弾かれる", async () => {
    // stubEnrichSeedはsourceTextをそのままactionDetailに含めるため、
    // sourceText自体に否定的な語があれば、検証ロジックが実際に機能することを確認できる
    // （スタブが常に「安全な」出力しか作らないダミーになっていないことの確認）。
    const result = await registerCandidates({
      connectionId: CONN,
      seeds: [makeSeed({ sourceText: "対応が遅く能力不足だと感じた" })],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });

    expect(result.candidatesRegistered).toBe(0);
    expect(result.validationFailed).toBe(1);
    expect(result.skippedForValidation[0]?.reason).toContain("negative_expression");
    expect(await repository.findAll()).toHaveLength(0); // DBには一切残らない
  });
});

describe("registerCandidates — AIプロバイダの差し替えとリスク低減策", () => {
  let repository: InMemoryCandidateRepository;
  beforeEach(() => {
    repository = new InMemoryCandidateRepository();
  });

  it("AI分析が失敗した候補は登録されず、ジョブ全体は継続する", async () => {
    const failingAnalyzer = {
      async analyze() {
        return { ok: false as const, reason: "[refusal] モデルが応答を拒否しました" };
      },
    };

    const result = await registerCandidates({
      connectionId: CONN,
      seeds: [makeSeed({ messageId: "msg-1" }), makeSeed({ messageId: "msg-2" })],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      analyzer: failingAnalyzer,
    });

    expect(result.candidatesRegistered).toBe(0);
    expect(result.analysisFailed).toBe(2);
    expect(result.skippedForValidation[0]?.reason).toContain("refusal");
    expect(await repository.findAll()).toHaveLength(0);
  });

  it("一部の候補だけAI分析が失敗しても、成功した分は登録される", async () => {
    let callCount = 0;
    const flakyAnalyzer = {
      async analyze() {
        callCount += 1;
        if (callCount === 1) {
          return { ok: false as const, reason: "[timeout] タイムアウト" };
        }
        return {
          ok: true as const,
          output: {
            actionDetail: "調査を実施した",
            summary: "感謝されていた",
            evidenceText: "ありがとうございます",
            categories: ["問題解決"],
            knowledgeCandidate: false,
            suggestedQuestions: ["どこが難しかったですか？"],
          },
        };
      },
    };

    const result = await registerCandidates({
      connectionId: CONN,
      seeds: [makeSeed({ messageId: "msg-1" }), makeSeed({ messageId: "msg-2" })],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      analyzer: flakyAnalyzer,
    });

    expect(result.candidatesRegistered).toBe(1);
    expect(result.analysisFailed).toBe(1);
  });

  it("重要：AIがスキーマ通りでも不適切な内容を返した場合、検証で弾かれ登録されない（二重の防御）", async () => {
    // Structured Outputsはスキーマの形は保証するが内容は保証しない。
    // ネガティブ表現を含む出力が来た場合、validateAiOutputが最後の砦になる。
    const badContentAnalyzer = {
      async analyze() {
        return {
          ok: true as const,
          output: {
            actionDetail: "対応したが能力不足だと感じた",
            summary: "感謝されていた",
            evidenceText: "ありがとうございます",
            categories: ["問題解決"],
            knowledgeCandidate: false,
            suggestedQuestions: [],
          },
        };
      },
    };

    const result = await registerCandidates({
      connectionId: CONN,
      seeds: [makeSeed()],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      analyzer: badContentAnalyzer,
    });

    expect(result.candidatesRegistered).toBe(0);
    expect(result.validationFailed).toBe(1);
    expect(result.analysisFailed).toBe(0); // AI呼び出し自体は成功している
    expect(await repository.findAll()).toHaveLength(0);
  });

  it("重要：maxAnalysisPerRunを超える候補はAI分析せず持ち越す（コスト暴走の防止）", async () => {
    let analyzeCallCount = 0;
    const countingAnalyzer = {
      async analyze() {
        analyzeCallCount += 1;
        return {
          ok: true as const,
          output: {
            actionDetail: "a",
            summary: "b",
            evidenceText: "ありがとうございます",
            categories: ["その他"],
            knowledgeCandidate: false,
            suggestedQuestions: [],
          },
        };
      },
    };

    const seeds = Array.from({ length: 10 }, (_, i) => makeSeed({ messageId: `msg-${i}` }));

    const result = await registerCandidates({
      connectionId: CONN,
      seeds,
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      analyzer: countingAnalyzer,
      maxAnalysisPerRun: 3,
    });

    expect(analyzeCallCount).toBe(3); // 上限を超えてAIを呼ばない
    expect(result.candidatesRegistered).toBe(3);
    expect(result.skippedByLimit).toBe(7);
  });

  it("analyzerを指定しない場合はスタブが使われる（実環境未整備でも動作する）", async () => {
    const result = await registerCandidates({
      connectionId: CONN,
      seeds: [makeSeed()],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });

    expect(result.candidatesRegistered).toBe(1);
    const [record] = await repository.findAll();
    expect(record?.actionDetail).toContain("AI未接続");
  });
});

describe("registerCandidates — AI分析の並列化（処理時間の最適化）", () => {
  let repository: InMemoryCandidateRepository;
  beforeEach(() => {
    repository = new InMemoryCandidateRepository();
  });

  function makeSlowAnalyzer(delayMs: number, tracker: { maxConcurrent: number; current: number }) {
    return {
      async analyze() {
        tracker.current += 1;
        tracker.maxConcurrent = Math.max(tracker.maxConcurrent, tracker.current);
        await new Promise((r) => setTimeout(r, delayMs));
        tracker.current -= 1;
        return {
          ok: true as const,
          output: {
            actionDetail: "a",
            summary: "b",
            evidenceText: "ありがとうございます",
            categories: ["その他"],
            knowledgeCandidate: false,
            suggestedQuestions: [],
          },
        };
      },
    };
  }

  it("指定した並列度でAI分析が同時実行される（逐次実行より速い）", async () => {
    const tracker = { maxConcurrent: 0, current: 0 };
    const seeds = Array.from({ length: 6 }, (_, i) => makeSeed({ messageId: `msg-${i}` }));

    await registerCandidates({
      connectionId: CONN,
      seeds,
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      analyzer: makeSlowAnalyzer(20, tracker),
      parallelism: 3,
    });

    expect(tracker.maxConcurrent).toBe(3);
  });

  it("重要：並列度を超えて同時実行しない（レート制限超過を防ぐ）", async () => {
    const tracker = { maxConcurrent: 0, current: 0 };
    const seeds = Array.from({ length: 10 }, (_, i) => makeSeed({ messageId: `msg-${i}` }));

    await registerCandidates({
      connectionId: CONN,
      seeds,
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      analyzer: makeSlowAnalyzer(10, tracker),
      parallelism: 2,
    });

    expect(tracker.maxConcurrent).toBeLessThanOrEqual(2);
  });

  it("並列化しても全件が正しく登録される（取りこぼしがない）", async () => {
    const tracker = { maxConcurrent: 0, current: 0 };
    const seeds = Array.from({ length: 7 }, (_, i) => makeSeed({ messageId: `msg-${i}` }));

    const result = await registerCandidates({
      connectionId: CONN,
      seeds,
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      analyzer: makeSlowAnalyzer(5, tracker),
      parallelism: 3,
    });

    expect(result.candidatesRegistered).toBe(7);
    expect(await repository.findAll()).toHaveLength(7);
  });

  it("並列度1でも正しく動作する（逐次実行にフォールバックできる）", async () => {
    const tracker = { maxConcurrent: 0, current: 0 };
    const seeds = Array.from({ length: 3 }, (_, i) => makeSeed({ messageId: `msg-${i}` }));

    const result = await registerCandidates({
      connectionId: CONN,
      seeds,
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      analyzer: makeSlowAnalyzer(5, tracker),
      parallelism: 1,
    });

    expect(tracker.maxConcurrent).toBe(1);
    expect(result.candidatesRegistered).toBe(3);
  });

  it("並列実行中に一部が失敗しても、成功した分は正しく登録される", async () => {
    let count = 0;
    const mixedAnalyzer = {
      async analyze() {
        count += 1;
        await new Promise((r) => setTimeout(r, 5));
        if (count % 2 === 0) return { ok: false as const, reason: "[timeout] タイムアウト" };
        return {
          ok: true as const,
          output: {
            actionDetail: "a",
            summary: "b",
            evidenceText: "ありがとうございます",
            categories: ["その他"],
            knowledgeCandidate: false,
            suggestedQuestions: [],
          },
        };
      },
    };

    const seeds = Array.from({ length: 6 }, (_, i) => makeSeed({ messageId: `msg-${i}` }));
    const result = await registerCandidates({
      connectionId: CONN,
      seeds,
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      analyzer: mixedAnalyzer,
      parallelism: 3,
    });

    expect(result.candidatesRegistered + result.analysisFailed).toBe(6);
    expect(result.candidatesRegistered).toBeGreaterThan(0);
  });
});

describe("registerCandidates — DB登録失敗時の挙動（基本設計書4.3節）", () => {
  it("重要：1件のDB登録失敗でジョブ全体が止まらない（AI分析済みの残りが無駄にならない）", async () => {
    const baseRepo = new InMemoryCandidateRepository();
    let callCount = 0;
    const flakyRepo = {
      ...baseRepo,
      findById: (id: number) => baseRepo.findById(id),
      findAll: () => baseRepo.findAll(),
      updateStatus: baseRepo.updateStatus.bind(baseRepo),
      findPendingSelfReviewPastDeadline: (n: string) =>
        baseRepo.findPendingSelfReviewPastDeadline(n),
      // 今回追加したメソッド。このテストの関心事（DB登録失敗時の挙動）とは無関係のため、
      // baseRepoへそのまま委譲するだけの最小スタブとする（機能ロジックは変更しない）。
      findVisibleToManager: (managedUserIds: readonly string[]) =>
        baseRepo.findVisibleToManager(managedUserIds),
      findByActorUserId: (actorUserId: string) => baseRepo.findByActorUserId(actorUserId),
      hideByManager: (id: number, t: string, n?: string) => baseRepo.hideByManager(id, t, n),
      softDeleteByActorUserId: (actorUserId: string, deletedAtIso: string) =>
        baseRepo.softDeleteByActorUserId(actorUserId, deletedAtIso),
      deleteByMessageDateBefore: (beforeIso: string) =>
        baseRepo.deleteByMessageDateBefore(beforeIso),
      deleteByDeletedAtBefore: (beforeIso: string) => baseRepo.deleteByDeletedAtBefore(beforeIso),
      // CandidateRepositoryに追加された経路②（FR-604本人削除申請）の
      // メソッド。このテストの検証対象ではないため、既存メソッドと同じく
      // インメモリ実装へそのまま委譲する（アサーションは変更していない）。
      deleteSelfRequestedBefore: (beforeIso: string) =>
        baseRepo.deleteSelfRequestedBefore(beforeIso),
      insertSeed: async (...args: Parameters<InMemoryCandidateRepository["insertSeed"]>) => {
        callCount += 1;
        if (callCount === 1) throw new Error("DBデッドロック（模擬）");
        return baseRepo.insertSeed(...args);
      },
    };

    const result = await registerCandidates({
      connectionId: CONN,
      seeds: [
        makeSeed({ messageId: "m1" }),
        makeSeed({ messageId: "m2" }),
        makeSeed({ messageId: "m3" }),
      ],
      repository: flakyRepo,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });

    expect(result.registrationFailed).toBe(1);
    expect(result.candidatesRegistered).toBe(2); // 残り2件は正常に登録される
    expect(result.skippedForValidation[0]?.reason).toContain("registration_failed");
  });

  it("DB登録失敗はvalidationFailedにカウントされない（原因の切り分けができる）", async () => {
    const baseRepo = new InMemoryCandidateRepository();
    const alwaysFailRepo = {
      ...baseRepo,
      findById: (id: number) => baseRepo.findById(id),
      findAll: () => baseRepo.findAll(),
      updateStatus: baseRepo.updateStatus.bind(baseRepo),
      findPendingSelfReviewPastDeadline: (n: string) =>
        baseRepo.findPendingSelfReviewPastDeadline(n),
      findVisibleToManager: (managedUserIds: readonly string[]) =>
        baseRepo.findVisibleToManager(managedUserIds),
      findByActorUserId: (actorUserId: string) => baseRepo.findByActorUserId(actorUserId),
      hideByManager: (id: number, t: string, n?: string) => baseRepo.hideByManager(id, t, n),
      softDeleteByActorUserId: (actorUserId: string, deletedAtIso: string) =>
        baseRepo.softDeleteByActorUserId(actorUserId, deletedAtIso),
      deleteByMessageDateBefore: (beforeIso: string) =>
        baseRepo.deleteByMessageDateBefore(beforeIso),
      deleteByDeletedAtBefore: (beforeIso: string) => baseRepo.deleteByDeletedAtBefore(beforeIso),
      // CandidateRepositoryに追加された経路②（FR-604本人削除申請）の
      // メソッド。このテストの検証対象ではないため、既存メソッドと同じく
      // インメモリ実装へそのまま委譲する（アサーションは変更していない）。
      deleteSelfRequestedBefore: (beforeIso: string) =>
        baseRepo.deleteSelfRequestedBefore(beforeIso),
      insertSeed: async () => {
        throw new Error("DB接続不可");
      },
    };

    const result = await registerCandidates({
      connectionId: CONN,
      seeds: [makeSeed()],
      repository: alwaysFailRepo,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
    });

    expect(result.registrationFailed).toBe(1);
    expect(result.validationFailed).toBe(0); // 検証は通っているので0であるべき
    expect(result.analysisFailed).toBe(0); // AI分析も成功しているので0であるべき
  });
});

describe("registerCandidates — 処理枠の公平配分（1スレッド独占の防止）", () => {
  let repository: InMemoryCandidateRepository;
  beforeEach(() => {
    repository = new InMemoryCandidateRepository();
  });

  it("重要：1つのメッセージ由来の候補が大量にあっても、処理枠を独占しない", async () => {
    // 長大なスレッド（返信100件）と、通常のメッセージ3件が混在する状況を模す。
    // 先頭からslice(0, N)で切ると、スレッド分だけで枠を使い切り、
    // 通常メッセージの候補が永久に処理されない。
    const threadSeeds = Array.from({ length: 100 }, (_, i) =>
      makeSeed({ messageId: "huge-thread", actorUserId: `thread-user-${i}` }),
    );
    const normalSeeds = [
      makeSeed({ messageId: "normal-1", actorUserId: "u-a" }),
      makeSeed({ messageId: "normal-2", actorUserId: "u-b" }),
      makeSeed({ messageId: "normal-3", actorUserId: "u-c" }),
    ];

    await registerCandidates({
      connectionId: CONN,
      seeds: [...threadSeeds, ...normalSeeds],
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      maxAnalysisPerRun: 10,
    });

    const registered = await repository.findAll();
    const normalRegistered = registered.filter((r) => r.messageId.startsWith("normal-"));

    // 通常メッセージ由来の候補が、枠から溢れずに処理されていること
    expect(normalRegistered.length).toBe(3);
  });

  it("候補数が上限以下なら全件処理される（公平配分が余計な取りこぼしを生まない）", async () => {
    const seeds = Array.from({ length: 5 }, (_, i) => makeSeed({ messageId: `msg-${i}` }));

    const result = await registerCandidates({
      connectionId: CONN,
      seeds,
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      maxAnalysisPerRun: 10,
    });

    expect(result.candidatesRegistered).toBe(5);
    expect(result.skippedByLimit).toBe(0);
  });

  it("同一メッセージ由来の候補しかない場合も、上限まで正しく処理される", async () => {
    const seeds = Array.from({ length: 20 }, (_, i) =>
      makeSeed({ messageId: "same-msg", actorUserId: `u-${i}` }),
    );

    const result = await registerCandidates({
      connectionId: CONN,
      seeds,
      repository,
      detectedAtIso: "2026-08-02T02:00:00Z",
      selfReviewPeriodDays: 3,
      maxAnalysisPerRun: 7,
    });

    expect(result.candidatesRegistered).toBe(7);
    expect(result.skippedByLimit).toBe(13);
  });
});
