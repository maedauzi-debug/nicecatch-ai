/**
 * 引用・転記の検出（誤検知の防止）。
 * 対応：要件定義書 9.1.9節
 *
 * 【なぜ必要か】感謝の言葉が書かれていても、それが「このチャネルで・今・この人に」
 * 向けられたものとは限らない。実測したところ、以下がいずれも本物の貢献と同じ
 * 信頼度highに判定されていた。
 *
 *   顧客メールの転記：「お客様からのメール：迅速なご対応ありがとうございました」
 *   過去ログの再掲：  「去年のスレッドですが参考まで→対応ありがとうございます」
 *   他チャネルの転記：「別チャネルでこう言われてました：おかげで解決しました」
 *   AI出力の貼り付け：「ChatGPTに聞いたらこう回答されました：ご質問ありがとうございます」
 *   翻訳文の共有：    「英語メールの訳：ありがとうございます、助かりました」
 *
 * これらを候補にすると、投稿者が「他人宛の感謝を自分の実績として持ち込んだ」形になり、
 * 1on1で提示された本人が困惑する。誤記録は本ツールの信頼性を根本から損なうため、
 * 取りこぼしを許容してでも誤検知を避ける（要件定義書4節の割り切り方針と同じ考え方）。
 *
 * 【blockquoteとの違い】Teamsの「引用して返信」機能はHTMLのblockquoteで表現され、
 * これは既にteamsMessages.tsで除去している。本モジュールが扱うのは、
 * 地の文としてコピー＆ペーストされた引用であり、HTML構造では判別できない。
 */

/**
 * 引用・転記元を示す表現。
 * 「〜より」「〜から」だけでは通常の文（「先ほどから調査しています」）と区別できないため、
 * 引用元の種類を示す語との組み合わせで判定する。
 */
const QUOTE_SOURCE_PATTERNS: readonly string[] = [
  // 他媒体からの転記
  "からのメール",
  "からの連絡",
  "メールより",
  "メールの内容",
  "メールを転記",
  "メールの訳",
  "議事録より",
  "議事録：",
  "マニュアルより",
  "ドキュメントより",
  "記事いわく",
  "記事より",
  "book",
  // 他チャネル・他スレッドからの転記
  "別チャネル",
  "他のチャネル",
  "別スレッド",
  "他スレッド",
  "別の場所で",
  "こう言われて",
  "と言われました",
  // 過去ログの再掲
  "去年の",
  "昨年の",
  "以前のスレッド",
  "過去のスレッド",
  "過去ログ",
  "前のやり取り",
  "当時の",
  // AI出力の貼り付け
  "chatgpt",
  "claude",
  "copilot",
  "geminiに",
  "aiに聞",
  "aiの回答",
  "生成aiで",
  "と回答されました",
  "こう回答され",
  // 転記であることの明示
  "参考まで→",
  "以下転記",
  "原文：",
  "引用：",
  "抜粋：",
  "転載",
];

/** 顧客・社外からの声であることを示す表現（社内メンバーの貢献ではない） */
const EXTERNAL_VOICE_PATTERNS: readonly string[] = [
  "お客様から",
  "顧客から",
  "先方から",
  "クライアントから",
  "取引先から",
  "ユーザーから",
  "お客様の声",
];

/**
 * 引用符で囲まれた部分が本文の大半を占めるか。
 * 「〜と言われました」のような明示的な語がなくても、
 * 鉤括弧や引用符で囲まれた長文は転記である可能性が高い。
 */
const QUOTE_RATIO_THRESHOLD = 0.5;

function containsAny(text: string, patterns: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return patterns.some((p) => lower.includes(p.toLowerCase()));
}

/** 引用符で囲まれた部分の文字数が本文に占める割合を返す */
function quotedRatio(text: string): number {
  if (text.length === 0) return 0;
  // 日本語・英語の代表的な引用符に対応する
  const matches = text.match(/[「『"“][^」』"”]{10,}[」』"”]/g) ?? [];
  const quotedLength = matches.reduce((sum, m) => sum + m.length, 0);
  return quotedLength / text.length;
}

export interface QuoteDetectionResult {
  isQuoted: boolean;
  /** 判定の根拠（ログ・デバッグ用） */
  reason?: "quote_source" | "external_voice" | "quote_ratio";
}

/**
 * メッセージ本文が、他所からの引用・転記を主体とするかを判定する。
 * trueの場合、その本文中の感謝表現は投稿者やチャネル参加者への感謝ではないため、
 * 候補として扱うべきではない。
 */
export function detectQuotedContent(text: string): QuoteDetectionResult {
  if (containsAny(text, EXTERNAL_VOICE_PATTERNS)) {
    return { isQuoted: true, reason: "external_voice" };
  }
  if (containsAny(text, QUOTE_SOURCE_PATTERNS)) {
    return { isQuoted: true, reason: "quote_source" };
  }
  if (quotedRatio(text) >= QUOTE_RATIO_THRESHOLD) {
    return { isQuoted: true, reason: "quote_ratio" };
  }
  return { isQuoted: false };
}
