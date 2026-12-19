/**
 * 貢献タイプの分類（見える化の軸）。
 * 対応：要件定義書 9.1.6節
 *
 * 【なぜ必要か】感謝された事実だけを拾うと、以下2つの問題がある。
 *   ① 感謝が発生しにくい貢献（相談対応・レビュー・知識共有）が見えない
 *   ② 感謝が少ない月は「0件」となり、本人が「貢献していない」と受け取ってしまう
 *      （要件定義書FR-607のゼロ件配慮と同じ問題）
 *
 * そこで貢献を複数の型に分類し、その分布を本人に見せる。
 * 「今月は感謝は少なかったが、相談対応が多かった」という気づきが得られ、
 * 1on1でも「最近よく相談されているね」と切り出せる。
 *
 * 【重要な制約】この分類はあくまで「自分の中での内訳」を示すためのもの。
 * メンバー間で件数を比較する用途には使わない（要件定義書2節の不可侵制約）。
 */

export type ContributionType =
  /** 明示的に感謝された */
  | "gratitude"
  /** 相談を受けて答えた（頼られている） */
  | "consultation"
  /** レビュー・指摘で品質に寄与した */
  | "review"
  /** 知識・手順を共有した */
  | "knowledge"
  /** 上記に当てはまらない反応（リアクションのみ等） */
  | "other";

/** 相談を示す表現。質問・依頼の形をとる */
const CONSULTATION_QUESTION_PATTERNS: readonly string[] = [
  "教えてください",
  "教えていただけ",
  "わかりますか",
  "分かりますか",
  "ご存知",
  "知っていますか",
  "相談したい",
  "相談があります",
  "困っています",
  "悩んでいます",
  "詰まっています",
  "どうすれば",
  "どうしたら",
  "アドバイス",
  "意見をいただけ",
  "見ていただけ",
  "助けてください",
];

/** 相談への回答を示す表現。回答者側の発言に現れる */
const CONSULTATION_ANSWER_PATTERNS: readonly string[] = [
  // 提案・助言の語尾。「〜とよいと思います」のように複数の言い回しが組み合わさるため、
  // 語幹（「と思います」「よいです」等）で拾う
  "と思います",
  "と思われます",
  "がよい",
  "が良い",
  "とよい",
  "と良い",
  "してみて",
  "確認してみ",
  "試してみ",
  "の可能性",
  "参考に",
  "以前も同じ",
  "手順としては",
  "原因としては",
  "対処としては",
  "こうすると",
  "こちらの方法",
];

/**
 * レビュー・指摘を示す表現。
 *
 * 【判定を厳しくしている理由】「確認しました」「見ました」は単独ではレビューの証拠に
 * ならない。単なる受領報告（「資料を確認しました」）や、部下からの報告への返答
 * （「確認しました、その方向で進めてください」）でも同じ表現が使われるため、
 * これらを含めると通常のやり取りがレビューとして計上されてしまう
 * （PoC-11の検証で実際に誤判定を検出したため除外した）。
 *
 * レビューとして扱うのは、指摘の内容や品質への言及が伴う表現に限定する。
 */
const REVIEW_PATTERNS: readonly string[] = [
  "レビュー",
  "指摘",
  "気になった",
  "修正した方が",
  "直した方が",
  "抜けています",
  "漏れています",
  "誤りがあ",
  "間違って",
  "typo",
  "誤字",
  "確認しましたが",
  "見ましたが",
];

/** 知識共有を示す表現 */
const KNOWLEDGE_PATTERNS: readonly string[] = [
  "共有します",
  "共有しました",
  "まとめました",
  "手順書",
  "ドキュメント",
  "wiki",
  "ナレッジ",
  "参考リンク",
  "調べた結果",
  "こちらに記載",
];

function containsAny(text: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => text.toLowerCase().includes(p.toLowerCase()));
}

export interface ContributionTypeInput {
  /** 対象者（貢献した人）の発言テキスト */
  actorText: string;
  /** 相手（感謝・質問した人）の発言テキスト */
  counterpartText: string;
  /** 感謝キーワードが検出されているか */
  hasGratitude: boolean;
  /**
   * 相手が対象者の部下かどうか。
   * 部下から上司への発言は「相談」とみなさない（上司が相談に乗るのは職務であり、
   * これを貢献としてカウントすると上司ほど数値が上がる構造になるため）。
   * 判定できない場合はfalseを渡す。
   */
  counterpartIsSubordinate: boolean;
}

/**
 * 貢献のタイプを判定する。
 *
 * 【判定の優先順位】明示的な感謝があればそれを最優先とする。
 * 感謝は最も確実な貢献の証跡であり、他の型に振り分けると本人にとって
 * 分かりにくくなるため。
 */
export function classifyContributionType(input: ContributionTypeInput): ContributionType {
  if (input.hasGratitude) return "gratitude";

  // 相談対応：相手が質問し、対象者が答えている構造が必要。
  // 「質問されただけ」では貢献にならない（誰も答えていない可能性がある）。
  const counterpartAsked = containsAny(input.counterpartText, CONSULTATION_QUESTION_PATTERNS);
  const actorAnswered = containsAny(input.actorText, CONSULTATION_ANSWER_PATTERNS);
  if (counterpartAsked && actorAnswered && !input.counterpartIsSubordinate) {
    return "consultation";
  }

  if (containsAny(input.actorText, REVIEW_PATTERNS)) return "review";
  if (containsAny(input.actorText, KNOWLEDGE_PATTERNS)) return "knowledge";

  return "other";
}

/** 貢献タイプの日本語表示名（画面表示用） */
export const CONTRIBUTION_TYPE_LABELS: Record<ContributionType, string> = {
  gratitude: "感謝されたこと",
  consultation: "相談に応えたこと",
  review: "レビュー・指摘",
  knowledge: "知識の共有",
  other: "その他の反応",
};
