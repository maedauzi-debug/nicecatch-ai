/**
 * 1on1資料への掲載候補選択（FR-506）。
 * 対応：要件定義書 FR-506、基本設計書 7.3節（SC-09）
 *
 * 仕様：新しい順に最大N件。同一カテゴリの連続は間引き、カテゴリの多様性を確保する。
 * 重要度順の並び替えは行わない（信頼度やAI判定によるランキングを一切使わない）。
 */

export interface SelectableCandidate {
  candidateId: number;
  messageDate: string; // ISO 8601
  categories: string[]; // 1件の候補が複数カテゴリを持ちうる
}

/**
 * candidatesを新しい順に並べ、同一カテゴリが直前の選択と連続しないよう間引きながら
 * 最大maxCount件を選ぶ。
 *
 * アルゴリズム：
 *   1. messageDate降順にソート
 *   2. 先頭から順に見て、直前に選んだ候補と主カテゴリ（categories[0]）が一致する場合はスキップ
 *   3. maxCountに達するか、リストを使い切ったら終了
 *   4. 多様性を優先した結果maxCountに届かない場合、スキップした候補で埋め直す
 *      （「掲載件数が減ってしまう」より「多少カテゴリが連続しても件数を優先する」方が実用的なため）
 */
export function selectCandidatesForOneOnOne(
  candidates: readonly SelectableCandidate[],
  maxCount: number,
): SelectableCandidate[] {
  const sorted = [...candidates].sort(
    (a, b) => new Date(b.messageDate).getTime() - new Date(a.messageDate).getTime(),
  );

  const selected: SelectableCandidate[] = [];
  const skipped: SelectableCandidate[] = [];
  let lastCategory: string | undefined;

  for (const candidate of sorted) {
    if (selected.length >= maxCount) break;
    const primaryCategory = candidate.categories[0];
    if (primaryCategory !== undefined && primaryCategory === lastCategory) {
      skipped.push(candidate);
      continue;
    }
    selected.push(candidate);
    lastCategory = primaryCategory;
  }

  // 多様性を優先した結果、件数が足りない場合はスキップ分から新しい順に埋める
  for (const candidate of skipped) {
    if (selected.length >= maxCount) break;
    if (!selected.includes(candidate)) {
      selected.push(candidate);
    }
  }

  // 埋め直しで順序が崩れるため、最終的に日付降順へ整列し直す
  return selected.sort(
    (a, b) => new Date(b.messageDate).getTime() - new Date(a.messageDate).getTime(),
  );
}
