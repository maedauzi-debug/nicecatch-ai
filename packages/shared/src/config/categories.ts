/**
 * 貢献カテゴリの統制語彙。
 * 対応：基本設計書5.3節（AI出力スキーマ）・7.3節（SC-06ダッシュボード カテゴリ別件数）
 *
 * 【なぜ必要か】categoriesを自由記述のままAIに生成させると、「問題解決」「課題解決」
 * 「トラブル対応」のように同じ意味でも表記がゆれ、以下2点が壊れる。
 *   ①ダッシュボードのカテゴリ別集計（FR-701）が事実上機能しなくなる
 *   ②1on1資料のカテゴリ多様性選択（FR-506・oneOnOneSelection.ts）が、表記ゆれのせいで
 *     「同じカテゴリ」を「別カテゴリ」と誤認識し、多様性判定の精度が落ちる
 *
 * 【sharedに置く理由】この語彙は、AI出力の検証（functions）・ダッシュボード表示（web）の
 * 両方から同じリストを参照する必要があるため、cross-packageのsharedに配置する。
 *
 * 初期セットは、要件定義書・基本設計書内でこれまで例示的に使われてきたカテゴリ名を
 * 起点に、重複・表記ゆれを整理して8個に絞った。運用開始後、PoC-05（AI精度検証）の結果を見て
 * 過不足があれば調整すること（増やしすぎるとAIの分類精度が落ちるため、際限なく増やさない）。
 */

export const CONTRIBUTION_CATEGORIES = [
  "問題解決",
  "支援・フォロー",
  "知識共有",
  "レビュー",
  "迅速対応",
  "品質向上",
  "育成・指導",
  "その他",
] as const;

export type ContributionCategory = (typeof CONTRIBUTION_CATEGORIES)[number];

export function isValidCategory(value: string): value is ContributionCategory {
  return (CONTRIBUTION_CATEGORIES as readonly string[]).includes(value);
}

/** 与えられたカテゴリ配列が、すべて統制語彙に含まれるかを検証する */
export function areAllValidCategories(categories: readonly string[]): boolean {
  return categories.length > 0 && categories.every(isValidCategory);
}
