/**
 * 第三者への功績帰属の検出（誤帰属バグの根本修正）。
 * 対応：誤帰属の根本原因分析（本リポジトリには含めていない）
 *
 * 【発見の経緯】「田中さんのおかげでライン止めずに済みました、ありがとうございました」
 * （投稿者：伊藤）にリアクションが付くと、リアクション経路の設計（対象者＝投稿者、
 * 無条件）により、伊藤が対象者として高信頼度で記録されていた。実際に貢献したのは
 * 田中だが、メンションがないため田中は候補にすらならない（FR-310）。
 *
 * 体系的テスト（poc15MisattributionCases.ts、20ケース）で検証したところ、
 * 「本文の主語（行動の実行者）が投稿者ではなく第三者である」というパターンが
 * 5類型・10ケースで再現し、単発のバグではなく構造的な欠陥であることを確認した。
 *
 * 【検出の考え方】
 * ①第三者が主語で行動を完了させた形（「〜さんが対応した」「〜さんのおかげで」）は
 *   投稿者への帰属を止める。
 * ②「私が」「自分で」「こちらで」等、投稿者自身が行動主体であることを示す表現が
 *   同じ本文にあれば、③の判定より優先して投稿者への帰属を認める
 *   （第三者から助言を受けつつ、実際の行動は投稿者自身が行ったケースを
 *   誤って抑制しないため。指示書のケースF・G・H）。
 * ③伝聞・引用（「〜さんから言われました」）も同様に投稿者への帰属を止める。
 *
 * 【限界】これもキーワード・構文パターンによる検出であり、完全ではない。
 * 「田中さんと相談して対応しました」のように解釈の余地があるケースは、
 * 「私が/自分で」等の明示がない限り、安全側（抑制する）に倒す設計とする。
 * 誤って人の実績を奪うリスクより、取りこぼすリスクの方が許容できるため
 * （要件定義書の一貫した設計判断：精度を優先し取りこぼしを許容する）。
 */

import { hasCompletionExpression } from "./pleasantryFilter";

/** 投稿者自身が行動主体であることを明示する表現。これがあれば③・④の判定より優先する */
const SELF_ACTION_MARKERS: readonly string[] = ["私が", "自分で", "こちらで", "僕が", "わたしが"];

/**
 * 第三者（〜さん等）が行動を完了させたことを示すパターン。
 * 人名そのものは特定できないため、「敬称＋助詞＋動詞」の構造で検出する。
 */
// 【重要：2つのグループに分ける理由（第2.5次PoC Phase5で発見）】
// 「おかげで」型（感謝の表明）と「さんが+動詞」型（第三者が行動主体と明言する構造）は、
// 曖昧さの度合いが異なる。「〜さんが対応しました」は文法上、行動の主語が第三者で
// あることに解釈の余地がないが、「皆さんのおかげです」は感謝の表明にすぎず、
// 同じ文中に投稿者自身の具体的な行動（「設定を変更して解決しました」等）が
// 別途あれば、投稿者自身も実際に動いた上で感謝を述べている可能性が高い。
// 実際に「色々あって大変でしたが、最終的には設定を変更して解決しました。
// 皆さんのおかげです」というケースで、投稿者自身の行動が明記されているにもかかわらず
// 「皆さんのおかげで」だけを理由に候補化自体を止めてしまう誤りを発見した。
// このため「おかげで」型は、具体的な完了動詞が別途あれば上書きを認める
// （detectThirdPartyAttribution内で判定）。「さんが+動詞」型は文法上の曖昧さが
// ないため、この上書きを認めない。

/** 感謝の表明型。具体的な完了動詞が別途あれば投稿者への帰属を認める（上書き可能） */
const GRATITUDE_PATTERNS: readonly RegExp[] = [
  // 「〜さんのおかげで」「〜くんのおかげで」（個人）
  /(さん|くん|ちゃん)の?おかげで/,
  // 集団への感謝（「チームのおかげで」「皆さんのおかげで」等）
  /(チーム|みんな|皆さん|周り|部署)の?おかげで/,
];

/** 第三者が行動主体であることが文法上明確な型。上書きを認めない */
const UNAMBIGUOUS_THIRD_PARTY_PATTERNS: readonly RegExp[] = [
  // 「〜さんが対応/解決/修正/変更/復旧/確認/実施/特定/気づいた/直した（してくれた）」。
  // 日本語は主語（さんが）と動詞の間に目的語が挟まる語順が一般的なため
  // （例：「鈴木さんが原因を特定してくれました」）、間に最大15字までの任意文字を許容する。
  // 「気づ」「直し」は第2.5次PoC Phase6で見落としを発見し追加した。
  /(さん|くん)が.{0,15}?(対応|解決|修正|変更|復旧|確認|実施|特定|作成|調査|気づ|直し)/,
  // 敬称（さん・くん）を伴わない役職・関係性での言及。「課長が対応しました」
  // 「先輩が対応してくれました」のように氏名の敬称ではなく役職・関係性の語で
  // 第三者を指すケースをPhase6で発見した。社内共通語彙として明示的に列挙する。
  /(課長|部長|係長|先輩|後輩|上司|同僚|担当者)が.{0,15}?(対応|解決|修正|変更|復旧|確認|実施|特定|作成|調査|気づ|直し)/,
  // 「〜さんと〜さんで対応して」のような複数人の行動（投稿者を含まない構造）
  /(さん|くん)と(.{1,10}さん)?で.{0,10}?(対応|解決|修正|復旧|作成)/,
  // 【依頼形】投稿者が第三者に依頼し、第三者が実作業を行った構造。
  // 「〜さんに対応してもらいました」「〜さんに調査を依頼しました」等。
  // 第2.5次PoC Phase6で、この類型がまったく検出されていないことが判明した
  // （「田中さんに対応してもらいました」等3件で誤って投稿者に帰属していた）。
  // 当初のパターンは「〜さんが〜した」という第三者主語の構造のみを見ており、
  // 「投稿者が〜さんに依頼した」という逆方向の構造を見逃していた。
  /(さん|くん)に.{0,15}?(して|直して|修正して|対応して|調査して|確認して)もらいました/,
  /(さん|くん)に.{0,10}?(調査|確認|対応|修正)を(依頼|お願い)しました/,
  /(さん|くん)に.{0,10}?お願いして/,
];

/** 第三者からの伝聞・引用を示すパターン */
const THIRD_PARTY_QUOTE_PATTERNS: readonly RegExp[] = [
  /(さん|くん)から.{0,15}(言われ|聞き|依頼され|指示され)/,
  /(さん|くん)に聞いたところ/,
];

function containsAnyString(text: string, needles: readonly string[]): boolean {
  return needles.some((n) => text.includes(n));
}

/**
 * 感謝表現（「〜のおかげで」）が含まれる文（「。」区切り）以外の部分に、
 * 投稿者自身の完了表現があるかどうかを判定する。
 *
 * 【修正理由】T04「佐藤さんのおかげで復旧しました。ありがとうございました。」で、
 * 「復旧」という完了表現が「のおかげで」と同一の文の中にあり、これは第三者
 * （佐藤さん）の行動を指しているにもかかわらず、以前の実装（hasCompletionExpression
 * を本文全体に対して素朴に適用）ではこれを「投稿者自身の完了表現」と誤認して
 * 上書きしてしまっていた（実API検証で実際に誤帰属を確認）。
 *
 * 「設定を変更して解決しました。皆さんのおかげです。」のように、投稿者自身の
 * 行動と第三者への感謝が別の文として存在するケースでは、正しく上書きを認める
 * 必要があるため、感謝表現を含む文を除いた「残りの文」だけを完了表現の
 * 判定対象とする。
 */
function hasCompletionExpressionOutsideMatchedSentence(text: string, matchIndex: number): boolean {
  const sentences = text.split("。");
  let cursor = 0;
  let matchedSentenceIndex = -1;
  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i] ?? "";
    const sentenceEnd = cursor + sentence.length;
    // "。"区切り文字の分（1文字）も含めて範囲判定する
    if (matchIndex >= cursor && matchIndex <= sentenceEnd) {
      matchedSentenceIndex = i;
      break;
    }
    cursor = sentenceEnd + 1;
  }
  const restSentences = sentences.filter((_, i) => i !== matchedSentenceIndex);
  return hasCompletionExpression(restSentences.join("。"));
}

export interface AttributionCheck {
  /** trueの場合、投稿者に功績を帰属させてはいけない */
  isThirdPartyAttribution: boolean;
  reason?: string;
}

/**
 * メッセージ本文が「第三者の功績」を報告しているものであり、
 * 投稿者（リアクション経路での暫定対象者）に帰属させるべきでないかを判定する。
 *
 * @param text マスキング済みのメッセージ本文（プレーンテキスト）
 */
export function detectThirdPartyAttribution(text: string): AttributionCheck {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { isThirdPartyAttribution: false };

  // 投稿者自身が行動主体であることが明示されていれば、
  // 第三者への言及があっても投稿者への帰属を認める（ケースF・G・H）
  if (containsAnyString(trimmed, SELF_ACTION_MARKERS)) {
    return { isThirdPartyAttribution: false };
  }

  const quoteMatch = THIRD_PARTY_QUOTE_PATTERNS.find((p) => p.test(trimmed));
  if (quoteMatch) {
    return {
      isThirdPartyAttribution: true,
      reason: "第三者からの伝聞・引用であり、投稿者自身の行動ではない",
    };
  }

  // 文法上曖昧さのない型（第三者が明確に行動主体）は無条件で帰属を止める
  const unambiguousMatch = UNAMBIGUOUS_THIRD_PARTY_PATTERNS.find((p) => p.test(trimmed));
  if (unambiguousMatch) {
    return {
      isThirdPartyAttribution: true,
      reason: "本文の主語が投稿者ではなく第三者であり、投稿者の成果ではない",
    };
  }

  // 感謝の表明型（「〜さんのおかげで」等）は、具体的な完了動詞が本文の別の箇所に
  // あれば、投稿者自身も実際に行動した上で感謝を述べていると判断し、帰属を認める。
  // 「皆さんのおかげです」のような集団への感謝の言葉だけで、投稿者自身の
  // 行動報告（例：「設定を変更して解決しました」）まで無視してしまう誤りを防ぐため。
  const gratitudeMatch = GRATITUDE_PATTERNS.find((p) => p.test(trimmed));
  if (gratitudeMatch) {
    const matchIndex = trimmed.search(gratitudeMatch);
    if (hasCompletionExpressionOutsideMatchedSentence(trimmed, matchIndex)) {
      return { isThirdPartyAttribution: false };
    }
    return {
      isThirdPartyAttribution: true,
      reason: "第三者（またはチーム）への感謝のみで、投稿者自身の具体的な行動が本文にない",
    };
  }

  return { isThirdPartyAttribution: false };
}
