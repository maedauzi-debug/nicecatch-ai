/**
 * 貢献の内訳集計（見える化）。
 * 対応：要件定義書 9.1.6節・FR-607
 *
 * 【目的】感謝された件数だけを見せると、感謝が発生しにくい貢献（相談対応・レビュー・
 * 知識共有）が見えず、感謝が少ない月は「0件」となって本人が落ち込む。
 * 貢献を複数の型に分けて内訳を見せることで、
 * 「今月は感謝は少なかったが、相談対応が多かった」という気づきが得られる。
 *
 * 【不可侵の制約】この集計はメンバー間の比較には使わない（要件定義書2節）。
 * 比較の対象は「自分の先月」のみ。他人の内訳を並べる画面を作ってはならない。
 */
import type { ContributionType } from "../config/contributionType";

export interface ContributionCount {
  type: ContributionType;
  count: number;
  /**
   * 全体に占める割合（0〜100の整数）。
   * 件数が少ないと割合が乱高下して誤解を招くため、
   * 総件数が閾値未満の場合はundefinedになる。
   */
  percentage?: number;
}

export interface ContributionInsight {
  totalCount: number;
  breakdown: ContributionCount[];
  /** 件数が少なく、割合表示が意味をなさない状態か */
  isSmallSample: boolean;
  /**
   * 今月最も多かった型。同数の場合や0件の場合はundefined。
   * 「今月は相談対応が多かったですね」という声かけの材料になる。
   */
  dominantType?: ContributionType;
  /** 前月と比べて増えた型（前月データがある場合のみ） */
  increasedTypes: ContributionType[];
}

/**
 * 割合表示を行う最小件数。
 * 3件で1件が33%と表示されると、実態以上に大きな差に見えてしまう。
 * 5件以上あれば、おおまかな傾向として読める。
 */
const MIN_SAMPLE_FOR_PERCENTAGE = 5;

const ALL_TYPES: readonly ContributionType[] = [
  "gratitude",
  "consultation",
  "review",
  "knowledge",
  "other",
];

/**
 * 貢献タイプの一覧から内訳を集計する。
 *
 * @param types 対象期間の候補それぞれの貢献タイプ
 * @param previousTypes 前月の貢献タイプ（省略可）。増減の算出に使う
 */
export function aggregateContributionInsight(
  types: readonly ContributionType[],
  previousTypes?: readonly ContributionType[],
): ContributionInsight {
  const totalCount = types.length;
  const isSmallSample = totalCount < MIN_SAMPLE_FOR_PERCENTAGE;

  const countMap = new Map<ContributionType, number>();
  for (const t of ALL_TYPES) countMap.set(t, 0);
  for (const t of types) countMap.set(t, (countMap.get(t) ?? 0) + 1);

  const breakdown: ContributionCount[] = ALL_TYPES.map((type) => {
    const count = countMap.get(type) ?? 0;
    return {
      type,
      count,
      // 件数が少ないときは割合を出さない（誤解を招くため）
      percentage:
        isSmallSample || totalCount === 0 ? undefined : Math.round((count / totalCount) * 100),
    };
  });

  // 最多の型。同数が複数ある場合は「これが多い」と言えないためundefinedにする
  const maxCount = Math.max(...breakdown.map((b) => b.count));
  const topTypes = breakdown.filter((b) => b.count === maxCount && b.count > 0);
  const dominantType = topTypes.length === 1 ? topTypes[0]!.type : undefined;

  // 前月比。前月データがなければ増減は算出しない
  const increasedTypes: ContributionType[] = [];
  if (previousTypes) {
    const prevMap = new Map<ContributionType, number>();
    for (const t of ALL_TYPES) prevMap.set(t, 0);
    for (const t of previousTypes) prevMap.set(t, (prevMap.get(t) ?? 0) + 1);

    for (const type of ALL_TYPES) {
      if ((countMap.get(type) ?? 0) > (prevMap.get(type) ?? 0)) {
        increasedTypes.push(type);
      }
    }
  }

  return { totalCount, breakdown, isSmallSample, dominantType, increasedTypes };
}
