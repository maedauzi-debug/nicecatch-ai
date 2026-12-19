/**
 * 信頼度の機械的判定。
 * 対応：基本設計書 5.5節
 *
 * 【設計判断（レビューで決定）】信頼度はAIに判定させず、この決定的なロジックで算出する。
 * 感謝キーワード・ポジティブリアクション・スレッド返信という3つの客観的信号の有無だけで
 * 決まるルールであり、AIの主観的な「雰囲気判断」に委ねるより一貫性が高い。AIの出力スキーマ
 * からconfidenceを外すことで、AIは実際に生成が必要なフィールド（actionDetail・summary・
 * categories・suggestedQuestions）に集中でき、間接的に他フィールドの精度向上も期待できる。
 *
 * 基本設計書5.5節のルール：
 *   high：感謝キーワード＋ポジティブリアクション＋スレッド返信の3要素が揃う
 *   medium：上記のうち2要素が揃う
 *   low：1要素のみで文脈が弱い
 *   （0要素の場合はそもそも候補化されない。FR-301/302/310により、候補が生成される時点で
 *   最低1つの信号は必ず立っている）
 */
import type { CandidateSeed } from "./candidateExtraction";
import { isNonContributionMessage, hasCompletionExpression } from "./pleasantryFilter";
import { detectQuotedContent } from "@nicecatch/shared";

export type Confidence = "high" | "medium" | "low";

export function calculateConfidence(
  seed: Pick<
    CandidateSeed,
    | "hasKeyword"
    | "hasPositiveReaction"
    | "hasThreadReply"
    | "sourceText"
    | "gratitudeAspects"
    | "signalType"
  >,
): Confidence {
  const signalCount = [seed.hasKeyword, seed.hasPositiveReaction, seed.hasThreadReply].filter(
    Boolean,
  ).length;

  // 【経路による基準の違い】3信号カウントはリアクション経路を前提とした基準である。
  // メンション経路（FR-310の経路②）は成立条件そのものが
  // 「本文に感謝キーワードがあり、かつ特定の人へのメンションがある」ことであり、
  // 対象者が一意に特定でき、感謝も明示されている最も確実な形にあたる。
  //
  // これを3信号で測ると、リアクションや返信が付かない限りlowのままとなり、
  // 「@田中さん レビューありがとうございました」という明確な感謝が
  // 初期運用（highのみ表示）で本人に一切見えない。実測でこの問題を確認したため、
  // メンション経路は候補化された時点でmediumを基準とする。
  const baseConfidence: Confidence =
    seed.signalType === "mention"
      ? signalCount >= 3
        ? "high"
        : "medium"
      : signalCount >= 3
        ? "high"
        : signalCount === 2
          ? "medium"
          : "low";

  // 精度向上：3信号が揃っていても、本文が挨拶・定型句・依頼だけで構成されている場合は
  // 貢献の報告ではない。実測では「お疲れ様です。ありがとうございました。」のような
  // 社交辞令が本物の貢献と同じhighに判定されていた。
  //
  // 完全に除外せず信頼度を1段下げるに留めるのは、判定が誤っていた場合でも
  // データ自体は残り、後から表示範囲を広げれば拾い直せるようにするため
  // （medium/lowもDBには登録される。基本設計書5.5節）。
  // 誤検知の防止：本文が他所からの引用・転記を主体とする場合、そこに書かれた感謝は
  // 投稿者やチャネル参加者へのものではない（顧客メールの転記、過去ログの再掲、
  // AI出力の貼り付け等）。これを候補にすると、他人宛の感謝が本人の実績として
  // 1on1に提示され、本人が困惑する。取りこぼしを許容してでも誤検知を避けるため、
  // 社交辞令（1段階の減点）より強く、最低のlowまで引き下げる。
  if (detectQuotedContent(seed.sourceText).isQuoted) {
    return "low";
  }

  if (isNonContributionMessage(seed.sourceText)) {
    if (baseConfidence === "high") return "medium";
    return "low";
  }

  // 無言リアクション対応（第2次PoC・A/Bテストで条件付き採用と判定）：
  // 感謝キーワードがなくても、リアクションのみが付いた実質的な内容を持つ投稿
  // （＝ここまでの isNonContributionMessage チェックを通過している。社交辞令・
  // 相槌・挨拶・依頼ではないことは既に確認済み）はmediumまで引き上げる。
  //
  // 【この判定に至った経緯】実測（PoC-14）で、紙詰まり解消・FAQ作成・
  // セキュリティ対応といった明確な改善報告が「👍のみ・感謝の言葉なし」のため
  // 信号1つ（low）に留まり、初期運用では一切表示されないことが判明した。
  // 50ケースのA/Bテスト（PoC-16）ではRecallが11%しかなく、実運用で最も
  // 頻出するであろう反応パターン（無言の👍）を製品として拾えていなかった。
  //
  // 【当初の実装ミスと修正】最初の実験実装では、この判定に独自の簡易な
  // 完了表現リストを直接使っており、「了解しました」「承知いたしました」まで
  // 誤って拾ってしまっていた（50件中5件の新規誤検知）。原因は
  // isNonContributionMessage が既に持つ安全機構（受諾の返事の除外・
  // 実質的な情報量が乏しい短文の除外）を再利用せず、パターン一致だけで
  // 独自に判定していたため。ここでは isNonContributionMessage を通過した
  // （＝それらの安全機構を既にくぐり抜けた）メッセージにのみ適用することで、
  // 同じ誤りを本番コードに持ち込まないようにしている。
  //
  // highにはしない。感謝の明示的な言葉がない以上、最上位の信頼度を与えるのは
  // 過大評価であるため。
  //
  // 【重要：完了表現の有無を必須条件とする】isNonContributionMessageがfalse
  // （＝挨拶・依頼・受諾の返事・極端に短い相槌ではない）というだけでは、
  // 「明日14時から定例会議です」のような単なる業務連絡や、
  // 「これっていつまでに対応必要ですか」のような質問も除外されない。
  // これらは完了報告ではないため、完了表現の有無を別途チェックする必要がある。
  // 実装当初、この条件を落として本番コードに反映してしまい、50件のA/Bテストで
  // 13件もの新規誤検知を出す不具合を起こした（要修正条件：isNonContributionMessage
  // だけでは「除外理由がない」ことしか意味せず、「完了報告である」ことは
  // 意味しない）。hasCompletionExpressionで実際に完了表現があることを確認する。
  if (
    baseConfidence === "low" &&
    !seed.hasKeyword &&
    seed.hasPositiveReaction &&
    hasCompletionExpression(seed.sourceText)
  ) {
    return "medium";
  }

  // 精度向上：感謝に具体的な裏付け（効果・負担・学び・救済への言及）がある場合は
  // 信頼度を1段階引き上げる（要件定義書9.1.3節）。
  // 「おかげで原因が特定できました」のような感謝は、行動の成果が語られており
  // 1on1の対話材料として明確に価値が高い。一方「資料ありがとうございます」のような
  // 受領の挨拶とは区別する必要がある。
  //
  // 引き上げのみで、該当しないことを理由に下げることはしない。感謝の表現は多様であり、
  // 列挙した語がなくても価値ある感謝は存在するため（取りこぼしを避ける）。
  if (seed.gratitudeAspects.length > 0) {
    if (baseConfidence === "medium") return "high";
    if (baseConfidence === "low") return "medium";
  }

  return baseConfidence;
}
