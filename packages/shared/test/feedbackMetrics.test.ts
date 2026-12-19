import { describe, it, expect } from "vitest";
import { summarizeFeedback, type FeedbackRecord } from "../src/lib/feedbackMetrics";

function rec(overrides: Partial<FeedbackRecord> = {}): FeedbackRecord {
  return {
    category: "問題解決",
    confidence: "high",
    adopted: true,
    ...overrides,
  };
}

/** 指定件数の記録を作る */
function many(count: number, overrides: Partial<FeedbackRecord> = {}): FeedbackRecord[] {
  return Array.from({ length: count }, () => rec(overrides));
}

describe("summarizeFeedback — 基本の集計", () => {
  it("全体の採用率を算出する", () => {
    const records = [...many(7, { adopted: true }), ...many(3, { adopted: false })];
    const result = summarizeFeedback(records);
    expect(result.totalCount).toBe(10);
    expect(result.overallAdoptionRate).toBe(70);
  });

  it("カテゴリ別に集計する", () => {
    const records = [
      ...many(10, { category: "問題解決", adopted: true }),
      ...many(10, { category: "知識共有", adopted: false, rejectionReason: "誤検出" }),
    ];
    const result = summarizeFeedback(records);
    expect(result.byCategory).toHaveLength(2);
    expect(result.byCategory.find((c) => c.category === "問題解決")?.adoptionRate).toBe(100);
  });

  it("信頼度別に集計する（しきい値調整の材料）", () => {
    const records = [
      ...many(10, { confidence: "high", adopted: true }),
      ...many(10, { confidence: "medium", adopted: false, rejectionReason: "誤検出" }),
    ];
    const result = summarizeFeedback(records);
    const high = result.byConfidence.find((c) => c.confidence === "high");
    expect(high?.adoptionRate).toBe(100);
  });

  it("0件でもエラーにならない", () => {
    const result = summarizeFeedback([]);
    expect(result.totalCount).toBe(0);
    expect(result.overallAdoptionRate).toBeUndefined();
  });
});

describe("summarizeFeedback — 件数が少ない場合の配慮", () => {
  it("件数が少ないときは率を出さない（実態以上の差に見えるのを防ぐ）", () => {
    const result = summarizeFeedback(many(3, { adopted: true }));
    expect(result.overallAdoptionRate).toBeUndefined();
  });

  it("10件以上あれば率を出す", () => {
    const result = summarizeFeedback(many(10, { adopted: true }));
    expect(result.overallAdoptionRate).toBe(100);
  });
});

describe("summarizeFeedback — 誤検出率の算出範囲", () => {
  it("重要：「対象外」「本人の非公開希望」は誤検出に含めない（精度を過小評価しないため）", () => {
    // 抽出は正しくても、業務外の話題だったり本人が非公開を希望すれば却下される。
    // これらを誤検出に数えると、抽出ロジックが実際より悪く見えてしまう
    const records = [
      ...many(10, { adopted: true }),
      ...many(10, { adopted: false, rejectionReason: "対象外" }),
      ...many(10, { adopted: false, rejectionReason: "本人の非公開希望" }),
    ];
    const result = summarizeFeedback(records);
    const category = result.byCategory[0];
    // 誤検出0件 / 精度対象10件（採用分のみ）= 0%
    expect(category?.falsePositiveRate).toBe(0);
  });

  it("「誤検出」を理由とする却下は誤検出率に反映される", () => {
    const records = [
      ...many(10, { adopted: true }),
      ...many(10, { adopted: false, rejectionReason: "誤検出" }),
    ];
    const result = summarizeFeedback(records);
    expect(result.byCategory[0]?.falsePositiveRate).toBe(50);
  });
});

describe("summarizeFeedback — バイアス増幅への歯止め（最重要）", () => {
  it("却下率が高いカテゴリは検討対象としてフラグを立てる", () => {
    const records = many(20, {
      category: "知識共有",
      adopted: false,
      rejectionReason: "対象外",
    });
    const result = summarizeFeedback(records);
    expect(result.byCategory[0]?.needsReview).toBe(true);
  });

  it("最重要：誤検出が少ないのに却下が多い場合、抽出抑制ではなく判断基準の検討を促す", () => {
    // 裏方作業（ドキュメント整備・地道なレビュー）は正しく抽出されているのに、
    // 管理者が「わざわざ1on1で話すほどではない」と却下しがち。
    // ここで自動的に抽出を抑制すると、見えにくい貢献がさらに見えなくなり、
    // ツールが解決しようとした問題をツール自身が悪化させる
    const records = many(20, {
      category: "知識共有",
      adopted: false,
      rejectionReason: "対象外", // 誤検出ではない
    });
    const result = summarizeFeedback(records);
    const note = result.byCategory[0]?.reviewNote ?? "";

    expect(note).toContain("過小評価");
    expect(note).toContain("抑制してはならない");
  });

  it("誤検出が多い場合は、抽出ロジックの見直しを促す（対処が正反対のため区別する）", () => {
    const records = many(20, {
      category: "その他",
      adopted: false,
      rejectionReason: "誤検出",
    });
    const result = summarizeFeedback(records);
    const note = result.byCategory[0]?.reviewNote ?? "";

    expect(note).toContain("抽出ロジック");
  });

  it("採用率が十分高いカテゴリにはフラグを立てない", () => {
    const records = many(20, { category: "問題解決", adopted: true });
    const result = summarizeFeedback(records);
    expect(result.byCategory[0]?.needsReview).toBe(false);
  });

  it("件数が少なくて率が出ない場合はフラグを立てない（少数のばらつきで判断しない）", () => {
    const records = many(3, { adopted: false, rejectionReason: "誤検出" });
    const result = summarizeFeedback(records);
    expect(result.byCategory[0]?.needsReview).toBe(false);
  });
});
