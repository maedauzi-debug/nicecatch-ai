/**
 * フィードバック指標の集計（抽出精度の改善材料）。
 * 対応：要件定義書 15節（KPI）・9.1.8節
 *
 * 【目的】人間の判断（採用・却下とその理由）を集計し、抽出ロジックの改善材料にする。
 * 「どのカテゴリの候補が採用されやすいか」「どの信頼度で誤検出が多いか」が分かれば、
 * キーワード辞書やしきい値を実データに基づいて調整できる。
 *
 * 【最重要の注意：バイアス増幅の罠】
 * この指標を「採用率が低いカテゴリは自動的に抽出を抑制する」という形で使ってはならない。
 *
 * 本ツールの目的は「見えにくい貢献を拾う」ことである（要件定義書1節）。
 * ところが管理者は、目立つ仕事（即レス対応・華やかな成果）を採用しやすく、
 * 裏方作業（ドキュメント整備・障害予防・地道なレビュー）を「わざわざ1on1で話すほどでは
 * ない」と却下しがちである。これは要件定義書3節が「声が大きい人・目立つ仕事の過大評価」
 * として警戒している現象そのものである。
 *
 * ここで採用率の低いカテゴリを自動抑制すると、
 *   裏方作業が却下される → システムが「これは不要」と学習 → 裏方作業を拾わなくなる
 *   → 裏方作業がますます見えなくなる
 * という悪循環が生まれ、ツールが解決しようとした問題を、ツール自身が悪化させる。
 *
 * したがってこの集計は「自動調整の入力」ではなく「人間が気づくための材料」として使う。
 * 却下率が高いカテゴリは、抑制するのではなく、
 * 「このカテゴリはなぜ却下され続けているのか」を人間が検討する対象として提示する。
 */

export type RejectionReason = "誤検出" | "対象外" | "本人の非公開希望" | "その他";

export interface FeedbackRecord {
  /** 貢献カテゴリ（統制語彙） */
  category: string;
  confidence: "high" | "medium" | "low";
  /** 管理者が1on1資料に採用したか */
  adopted: boolean;
  /** 却下された場合の理由 */
  rejectionReason?: RejectionReason;
}

export interface CategoryMetrics {
  category: string;
  totalCount: number;
  adoptedCount: number;
  /** 採用率（0〜100の整数）。件数が少ない場合はundefined */
  adoptionRate?: number;
  /**
   * 誤検出率（0〜100の整数）。「誤検出」を理由に却下された割合。
   * 「対象外」「本人の非公開希望」は抽出の精度問題ではないため分母から除く。
   */
  falsePositiveRate?: number;
  /**
   * 人間による確認が必要な兆候があるか。
   * 自動抑制はせず、運用担当者に検討を促すためのフラグ（上記「バイアス増幅の罠」参照）。
   */
  needsReview: boolean;
  /** needsReviewの理由（運用担当者への説明） */
  reviewNote?: string;
}

export interface FeedbackSummary {
  totalCount: number;
  overallAdoptionRate?: number;
  byCategory: CategoryMetrics[];
  byConfidence: { confidence: string; totalCount: number; adoptionRate?: number }[];
}

/**
 * 率を算出する最小件数。
 * 3件中1件で33%と出ると実態以上の差に見えるため、一定数がそろうまで率を出さない。
 */
const MIN_SAMPLE_FOR_RATE = 10;

/**
 * 却下率がこの値を超えるカテゴリは、人間による検討対象として提示する。
 * 自動抑制はしない（バイアス増幅を避けるため）。
 */
const HIGH_REJECTION_THRESHOLD = 70;

function rate(numerator: number, denominator: number): number | undefined {
  if (denominator < MIN_SAMPLE_FOR_RATE) return undefined;
  return Math.round((numerator / denominator) * 100);
}

/**
 * フィードバック記録から指標を集計する。
 *
 * 戻り値は運用担当者が抽出ロジックの改善を検討するための材料であり、
 * システムが自動的に抽出範囲を変更するための入力ではない。
 */
export function summarizeFeedback(records: readonly FeedbackRecord[]): FeedbackSummary {
  const totalCount = records.length;
  const adoptedTotal = records.filter((r) => r.adopted).length;

  const categoryNames = [...new Set(records.map((r) => r.category))].sort();
  const byCategory: CategoryMetrics[] = categoryNames.map((category) => {
    const inCategory = records.filter((r) => r.category === category);
    const adoptedCount = inCategory.filter((r) => r.adopted).length;
    const adoptionRate = rate(adoptedCount, inCategory.length);

    // 誤検出率は「抽出の精度問題」に限定して算出する。
    // 「対象外」（業務外の話題）「本人の非公開希望」は抽出が正しくても却下されるため、
    // これらを誤検出に含めると精度を過小評価してしまう。
    const precisionScope = inCategory.filter(
      (r) => r.adopted || r.rejectionReason === "誤検出" || r.rejectionReason === "その他",
    );
    const falsePositives = precisionScope.filter((r) => r.rejectionReason === "誤検出").length;
    const falsePositiveRate = rate(falsePositives, precisionScope.length);

    let needsReview = false;
    let reviewNote: string | undefined;

    if (adoptionRate !== undefined && adoptionRate < 100 - HIGH_REJECTION_THRESHOLD) {
      needsReview = true;
      // 誤検出が多いのか、それとも「拾えてはいるが管理者が価値を認めていない」のかで
      // 対処が正反対になるため、区別して提示する
      if (falsePositiveRate !== undefined && falsePositiveRate >= 50) {
        reviewNote = "誤検出が多い。抽出ロジック（キーワード辞書・判定条件）の見直しを検討する。";
      } else {
        reviewNote =
          "抽出は正しいが採用されていない。このカテゴリの貢献が過小評価されていないか、" +
          "管理者側の判断基準を検討する（自動的に抽出を抑制してはならない。要件定義書9.1.8節）。";
      }
    }

    return {
      category,
      totalCount: inCategory.length,
      adoptedCount,
      adoptionRate,
      falsePositiveRate,
      needsReview,
      reviewNote,
    };
  });

  const confidenceLevels = ["high", "medium", "low"];
  const byConfidence = confidenceLevels.map((confidence) => {
    const inLevel = records.filter((r) => r.confidence === confidence);
    return {
      confidence,
      totalCount: inLevel.length,
      adoptionRate: rate(inLevel.filter((r) => r.adopted).length, inLevel.length),
    };
  });

  return {
    totalCount,
    overallAdoptionRate: rate(adoptedTotal, totalCount),
    byCategory,
    byConfidence,
  };
}
