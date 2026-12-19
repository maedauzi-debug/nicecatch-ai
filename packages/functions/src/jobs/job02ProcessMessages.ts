/**
 * JOB-02：前処理・候補抽出。
 * 対応：基本設計書 4.1節（ジョブ一覧）・4.2節（JOB-02仕様）・要件定義書FR-203
 *
 * 【重要】この関数はDBへの永続化を行わない。マスキング・候補抽出（種の生成）までが
 * JOB-02の責務であり、T_CANDIDATEへの登録はAI分析（JOB-03）が成功した後に行う
 * （job03RegisterCandidates.ts）。
 *
 * 【重要な修正（レビューで発見）】FR-203「スレッド内の親メッセージと返信を文脈として結合する」が
 * 実装当初は満たされていなかった。返信（message.replies）を取得はしていたが、候補抽出は
 * 親メッセージの本文しか見ておらず、返信に付いた感謝表現・リアクションを完全に無視していた。
 * これは企画書5.2節が最初から指摘していた「本当に重要な支援ほど、結論だけが返信として残り、
 * チャットログだけでは全体像が分からない」という課題そのものであり、見落としの影響が大きい。
 * 修正後は、返信もそれぞれ独立した信号源として候補抽出にかけ、返信由来の候補には
 * 親メッセージの内容を文脈として付与する。
 *
 * 処理順序（基本設計書4.2節の記載順を厳守）：
 *   1. 個人情報マスキング（FR-204）→ 2. スレッド文脈結合（FR-203）→ 3. 候補抽出（FR-301/302/310）
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import { extractPlainText, maskPersonalInfo, detectQuotation } from "@nicecatch/shared";
import { extractCandidateSeeds, type CandidateSeed } from "../lib/candidateExtraction";
import { filterOutGuestInvolvement, type GuestUserChecker } from "../lib/guestFilter";
import { isBotOrSystemMessage } from "../lib/botFilter";

export interface Job02Params {
  messages: readonly ChatMessage[];
  teamId: string;
  channelId: string;
  /** 生成する候補（CandidateSeed）に設定するConnection ID */
  connectionId: string;
  /** FR-107：actor・counterpartのいずれかがゲストの場合、候補を除外するための判定器 */
  guestChecker: GuestUserChecker;
}

export interface Job02Result {
  messagesProcessed: number;
  repliesProcessed: number;
  seeds: CandidateSeed[];
  piiMaskedCount: number;
  /** FR-107：ゲスト関与のため除外された種の件数 */
  guestExcludedCount: number;
  /** FR-104：Bot・システムメッセージとして除外されたメッセージ・返信の件数 */
  botExcludedCount: number;
  /** 引用・転記を含むため除外されたメッセージ・返信の件数（要件定義書9.1.4節） */
  quotationExcludedCount: number;
  /** 長さ上限を超えて末尾を切り詰めたメッセージ・返信の件数（コスト・エラー監視用） */
  truncatedCount: number;
}

/**
 * AI分析へ渡す1メッセージあたりの最大文字数。
 *
 * 【なぜ必要か】Teamsのメッセージには長大な貼り付け（ログ全文、議事録、コードブロック等）が
 * 混ざりうる。実際に10万文字のメッセージを流したところ、そのままAIへ渡る実装になっていた。
 * 日本語は概ね1文字≒1トークンのため、これは1リクエストで約10万トークンに相当し、
 * モデルのコンテキスト上限を超えて400エラーになるか、通ったとしても1件で不相応なコストがかかる。
 *
 * 【この値の根拠】感謝の文脈を読み取るのに数千字あれば十分であり、
 * それを超える部分は貼り付けられた資料であることが多く、貢献の判断材料にならない。
 * 4000文字（≒4kトークン）を上限とし、超過分は末尾を切り捨てる。
 * 冒頭を残すのは、感謝の言葉や本題が文頭付近に書かれることが多いため。
 */
const MAX_SOURCE_TEXT_LENGTH = 4000;

/**
 * 上限を超えるテキストを切り詰める。切り詰めた事実が分かるよう印を付ける。
 *
 * 【サロゲートペアへの配慮】絵文字や一部の漢字はJavaScriptの文字列上2要素で表現される
 * （サロゲートペア）。単純に slice() すると、ちょうど境界で絵文字が半分に切れ、
 * 孤立サロゲートという不正な文字が残る。これはJSON化してAPIへ送る際に文字化けや
 * エラーの原因になるため、コードポイント単位で切り出す。
 */
function truncateForAi(text: string): { text: string; truncated: boolean } {
  if (text.length <= MAX_SOURCE_TEXT_LENGTH) return { text, truncated: false };

  // [...text] はコードポイント単位で分割するため、サロゲートペアを分断しない
  const codePoints = [...text];
  if (codePoints.length <= MAX_SOURCE_TEXT_LENGTH) return { text, truncated: false };

  return {
    text: codePoints.slice(0, MAX_SOURCE_TEXT_LENGTH).join("") + "…（以降は長さ上限のため省略）",
    truncated: true,
  };
}

function maskAndBuildMessage(message: ChatMessage): {
  masked: ChatMessage;
  maskedText: string;
  maskedCount: number;
  truncated: boolean;
} {
  const rawText = extractPlainText(message);
  const { maskedText, maskedCount } = maskPersonalInfo(rawText);
  // マスキング後に切り詰める。順序が逆だと、切り捨てられた部分に個人情報が残ったまま
  // 別経路（ログ等）へ流れる余地が生まれるため。
  const { text: cappedText, truncated } = truncateForAi(maskedText);
  const masked: ChatMessage = { ...message, body: { ...message.body, content: cappedText } };
  return { masked, maskedText: cappedText, maskedCount, truncated };
}

/**
 * 取得済みメッセージ群（返信を含む）からマスキング・候補抽出を行い、
 * AI分析待ちの種（CandidateSeed）を返す。
 *
 * メンション検出はmessage.mentions配列を直接参照するため（body内の<at>タグをパースする
 * わけではない）、bodyを平文で置き換えてもメンション抽出には影響しない。
 */
export function extractSeeds(params: Job02Params): Job02Result {
  const { messages, teamId, channelId, connectionId, guestChecker } = params;

  const allSeeds: CandidateSeed[] = [];
  let piiMaskedCount = 0;
  let repliesProcessed = 0;
  let botExcludedCount = 0;
  let truncatedCount = 0;
  let quotationExcludedCount = 0;

  for (const message of messages) {
    // FR-104：Bot・システムメッセージは候補抽出の対象外。
    // 親メッセージがBotの場合、その返信自体は人間のものでありうるため、
    // 親をスキップしても返信の処理は続ける（returnではなくフラグで制御する）。
    const rootIsBot = isBotOrSystemMessage(message);
    if (rootIsBot) botExcludedCount += 1;

    const root = maskAndBuildMessage(message);
    // 引用・転記された感謝を、転記した人の貢献として拾わない（要件定義書9.1.4節）。
    // 誤った人に実績が帰属すると、本人が1on1で「これは自分の成果ではない」と
    // 否定する事態を招き、ツールの信頼性を根本から損なうため、
    // 信頼度の減点ではなく候補化そのものを行わない。
    const rootIsQuotation = detectQuotation(root.maskedText).isQuoted;
    if (rootIsQuotation) quotationExcludedCount += 1;

    if (!rootIsBot && !rootIsQuotation) {
      piiMaskedCount += root.maskedCount;
      if (root.truncated) truncatedCount += 1;
      // 最上位メッセージでは parentMessageId = 自身のID。
      // Microsoft Learn（Teamsのディープリンク）の例でも、最上位メッセージは
      // messageId と parentMessageId が同値になっている。
      allSeeds.push(
        ...extractCandidateSeeds(root.masked, teamId, channelId, connectionId, message.id),
      );
    }

    // FR-203：返信もそれぞれ独立した信号源として処理する
    const replies = message.replies ?? [];
    for (const reply of replies) {
      // FR-104：返信側にもBot判定を適用する（Botによる自動返信を拾わないため）
      if (isBotOrSystemMessage(reply)) {
        botExcludedCount += 1;
        continue;
      }

      const replyResult = maskAndBuildMessage(reply);
      if (detectQuotation(replyResult.maskedText).isQuoted) {
        quotationExcludedCount += 1;
        continue;
      }

      repliesProcessed += 1;
      piiMaskedCount += replyResult.maskedCount;
      if (replyResult.truncated) truncatedCount += 1;

      // 返信では parentMessageId = ルートメッセージのID。
      // この値は推測ではなく、いま走査している message（ルート）のIDそのものである。
      // Graphから取得できなかった場合（message.id が未設定）はundefinedのままとなり、
      // DBにはNULLが入る（リンクは表示しない）。
      const replySeeds = extractCandidateSeeds(
        replyResult.masked,
        teamId,
        channelId,
        connectionId,
        message.id,
      );

      // 文脈結合（FR-203）：返信由来の候補には、親メッセージの内容を文脈として付与する。
      // これにより、JOB-03（AI分析）は「何に対する返信か」を踏まえた要約を作れる。
      // 親がBotの場合でも、返信の文脈としては有用なため結合自体は行う。
      for (const seed of replySeeds) {
        seed.sourceText = `${root.maskedText}\n---\n${replyResult.maskedText}`;
      }

      allSeeds.push(...replySeeds);
    }
  }

  // FR-107：ゲストが関与する候補を除外する（候補化の最終段階で一括して適用）
  const beforeGuestFilterCount = allSeeds.length;
  const filteredSeeds = filterOutGuestInvolvement(allSeeds, guestChecker);
  const guestExcludedCount = beforeGuestFilterCount - filteredSeeds.length;

  return {
    messagesProcessed: messages.length,
    repliesProcessed,
    seeds: filteredSeeds,
    piiMaskedCount,
    guestExcludedCount,
    botExcludedCount,
    truncatedCount,
    quotationExcludedCount,
  };
}
