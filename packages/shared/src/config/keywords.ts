/**
 * 感謝ワード・リアクションの辞書（既定値）と、実行時に差し替え可能な設定。
 * 対応：要件定義書 9.1節
 *
 * 【汎用性についての設計方針】キーワード・リアクションの一覧は、会社・チームの言語運用に
 * よって最適な内容が変わる（要件定義書9.1節の辞書はあくまで初期値）。ソースコードを
 * フォークせずに運用側で調整できるよう、setExtractionConfig()で実行時に差し替え可能に
 * している。本番では、この値をM_SYSTEM_PARAM（基本設計書6.2節）から読み込んで
 * 起動時に一度設定する想定（ロガーのsetLogLevel()と同じパターン）。
 *
 * リアクションについては、Microsoft Graphの公式スキーマ（chatMessageReaction）の
 * ドキュメント上はreactionTypeが like / angry / sad / laugh / heart / surprised という
 * 英語文字列と記載されている。しかし実機（3786a3a9-...テナント、2026-09-22実測）では、
 * reactionTypeの値としてUnicode絵文字がそのまま返ることを確認した
 * （Like→"👍"、Heart→"❤️"、Laugh→"😆"、Angry→"😠"、Surprised→"😮"、
 * カスタム絵文字のPink heart→"🩷"）。DEFAULT_POSITIVE_REACTIONSはこの実測値に
 * 合わせている（ドキュメント上の英語文字列ではない）。
 */

/**
 * 日本語の感謝キーワード。
 *
 * 【設計方針】部分一致で判定するため、より短い語を登録すれば長い語も拾える
 * （「ありがとう」があれば「確認ありがとうございます」も一致する）。
 * 冗長な登録は辞書のメンテナンス性を下げるだけなので、語幹に絞る。
 *
 * 【表記ゆれへの対応】日本語は同じ意味でも表記が大きく揺れる。
 * 実際に検証したところ「有難う」「助かった」（口語）「アリガトウ」（カタカナ）が
 * 見逃されていた。これらは職場で日常的に使われるため、拾えないと貢献の取りこぼしになる。
 * 一方、半角カナ（ｱﾘｶﾞﾄｳ）はビジネスチャットでの使用頻度が低く、
 * 正規化処理を入れるコストに見合わないため対象外とする（PoC-04で実データを見て判断）。
 *
 * 【誤検出について】部分一致のため「感謝祭」のような無関係な語も拾いうる。
 * 日本語で単語境界を厳密に判定するのは形態素解析が必要で、MVPの範囲に対して過大。
 * ただしキーワードの一致だけでは候補にならず、リアクションまたはメンションが
 * 併存して初めて候補化される（FR-301・FR-302・FR-310）ため、実害は限定的と判断する。
 * PoC-04・PoC-05で実データの誤検出率を測り、問題があれば辞書を調整すること。
 */
const DEFAULT_KEYWORDS_JA: readonly string[] = [
  // 感謝（ひらがな・漢字・カタカナの表記ゆれ）
  "ありがとう",
  "有難う",
  "ありがと", // 「ありがと！」等のくだけた表記
  "アリガト",
  "感謝",
  "多謝",
  // 助かった系（丁寧語・口語の両方）
  "助かり",
  "助かる",
  "助かった",
  "たすかり",
  "たすかっ",
  // 称賛
  "ナイス",
  "さすが",
  "神対応",
  "素晴らし",
  "すばらし",
  "お見事",
  "ありがたい",
  "ありがたく",
  // 対応への評価
  "早い対応",
  "迅速",
  "丁寧に",
  "分かりやすい",
  "わかりやすい",
];

const DEFAULT_KEYWORDS_EN: readonly string[] = [
  "thanks",
  "thank you",
  "appreciate",
  "great catch",
  "nice catch",
  "helpful",
  "awesome",
  "well done",
  "good point",
  "saved me",
  "quick response",
];

/** Graph API公式スキーマで確認できている基本リアクション（6種）。これは設定変更の対象外（Graph API仕様そのもののため） */
export const GRAPH_BASE_REACTION_TYPES = [
  "like",
  "angry",
  "sad",
  "laugh",
  "heart",
  "surprised",
] as const;

/** ネガティブ表現のため、ポジティブ判定の対象から明示的に除外する（設定変更の対象外） */
export const NEGATIVE_REACTION_TYPES = ["angry", "sad"] as const;

// 実測値（Like・Heart）。Graph公式ドキュメント上の英語文字列"like"/"heart"ではない点に注意。
const DEFAULT_POSITIVE_REACTIONS: readonly string[] = ["👍", "❤️"];

export interface ExtractionConfig {
  keywordsJa: readonly string[];
  keywordsEn: readonly string[];
  positiveReactions: readonly string[];
}

let currentConfig: ExtractionConfig = {
  keywordsJa: DEFAULT_KEYWORDS_JA,
  keywordsEn: DEFAULT_KEYWORDS_EN,
  positiveReactions: DEFAULT_POSITIVE_REACTIONS,
};

/**
 * キーワード・リアクション設定を差し替える。各パッケージ（functions等）の起動処理で、
 * M_SYSTEM_PARAMから読み込んだ値を使って一度だけ呼び出す想定。
 * 呼ばない場合は要件定義書9.1節の既定値がそのまま使われる。
 */
export function setExtractionConfig(config: Partial<ExtractionConfig>): void {
  currentConfig = { ...currentConfig, ...config };
}

/** 現在の設定を取得する（テスト・デバッグ用） */
export function getExtractionConfig(): ExtractionConfig {
  return currentConfig;
}

/** テスト用：既定値にリセットする */
export function resetExtractionConfig(): void {
  currentConfig = {
    keywordsJa: DEFAULT_KEYWORDS_JA,
    keywordsEn: DEFAULT_KEYWORDS_EN,
    positiveReactions: DEFAULT_POSITIVE_REACTIONS,
  };
}

/**
 * 与えられたメッセージ本文に、感謝キーワードが含まれるかを判定する。
 * 単純な部分一致。誤検出（例：「対応ありがとう」の一部だけで判定される等）は
 * PoC-04（フィルタ通過率の実測）で許容範囲かを確認する。
 */
export function containsKeyword(text: string): boolean {
  const lower = text.toLowerCase();
  const allKeywords = [...currentConfig.keywordsJa, ...currentConfig.keywordsEn];
  return allKeywords.some((kw) => lower.includes(kw.toLowerCase()));
}

/**
 * 感謝キーワードに一致した部分を取り除いたテキストを返す。
 *
 * 【用途】「ありがとう！助かった！」のように、感謝の語を並べただけで
 * 誰が何をしたのかが書かれていないメッセージを検出するために使う。
 * 単純な文字数では「ありがとう助かった」（9文字）と「原因が判明しました」（9文字）を
 * 区別できないが、感謝キーワードを除いた残りで見ると、前者はほぼ空、
 * 後者は「原因が判明」という実質的な内容が残る。
 */
export function removeKeywordMatches(text: string): string {
  const allKeywords = [...currentConfig.keywordsJa, ...currentConfig.keywordsEn].sort(
    (a, b) => b.length - a.length, // 長い語から除去し、短い語による過剰除去を防ぐ
  );
  let result = text;
  for (const kw of allKeywords) {
    result = result.split(kw).join("").split(kw.toLowerCase()).join("");
  }
  return result;
}

/** 与えられたreactionTypeの配列に、ポジティブ判定対象が1つでも含まれるか */
/**
 * ポジティブなリアクションが含まれるかを判定する。
 *
 * 【社内カスタム絵文字への対応】Teamsでは組織独自のカスタム絵文字を登録でき、
 * 「ありがとう」「感謝」といった専用アイコンを運用している職場も多い。
 * これらはGraph APIのreactionTypeとして、公式6種とは異なる独自の文字列で返る
 * （具体的な値はテナントごとに異なるため、PoC-02の実機検証で確認する）。
 *
 * 判定は完全一致で行うため、確認した値を positiveReactions に追加すれば拾えるようになる。
 * 設定はM_SYSTEM_PARAM.positive_reaction_typesで管理し、コード改修なしに変更できる。
 * カスタム絵文字は「感謝」の意図が明確なことが多く、通常の👍より強い信号になりうるため、
 * 導入時に必ず棚卸しすること。
 */
export function containsPositiveReaction(reactionTypes: readonly string[]): boolean {
  return reactionTypes.some((r) => currentConfig.positiveReactions.includes(r));
}
