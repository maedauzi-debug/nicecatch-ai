/**
 * 候補抽出ロジック（FR-301・FR-302・FR-310）。
 * 対応：要件定義書 FR-301, FR-302, FR-310、基本設計書 4.2節（JOB-02）・5.4節
 *
 * 対象者特定は基本設計書5.4節の表のとおり2経路のみとする。本文中の氏名のみによる
 * 対象者推定は、同姓者がいる場合に誤記録となるリスクが高いため実装しない
 * （要件定義書4節・割り切り事項8）。
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import {
  containsKeyword,
  containsPositiveReaction,
  extractPlainText,
  analyzeGratitudeQuality,
  classifyContributionType,
  type GratitudeAspect,
  type ContributionType,
} from "@nicecatch/shared";
import { detectThirdPartyAttribution } from "./thirdPartyAttributionDetector";

export type SignalType = "reaction" | "mention";

/**
 * AI分析（JOB-03）に渡す前の候補の種。actionDetail等のAI生成フィールドはまだ持たない。
 *
 * hasKeyword/hasPositiveReaction/hasThreadReplyは、信頼度の機械的判定（confidenceCalculator.ts、
 * 基本設計書5.5節）に使う信号。生成経路（signalType）とは独立に、メッセージ全体の特徴として
 * 3つとも記録する（例：メンション経路で生成された候補でも、同じメッセージにリアクションが
 * 付いていればhasPositiveReactionはtrueになる）。
 */
export interface CandidateSeed {
  /**
   * 候補が属するConnection。T_CANDIDATE.connection_id（NOT NULL）へ書き込む値。
   * 現在は呼び出し元（Trigger）が渡す暫定の固定値が、JOB-01→JOB-02を経由してここに入る。
   */
  connectionId: string;
  teamId: string;
  channelId: string;
  messageId: string;
  /**
   * スレッドの親（ルート）メッセージID。
   * Teamsのディープリンク（https://teams.microsoft.com/l/message/...）が要求する
   * parentMessageId に対応する。最上位メッセージ由来の候補では messageId と同値、
   * 返信由来の候補ではルートメッセージのIDが入る。
   *
   * 【undefinedになる場合】呼び出し元が親メッセージIDを渡さなかった場合（デモ・
   * テスト等）。推測値で補完せず undefined のままとし、DBにはNULLを書き込む。
   * リンクは値が揃っているときだけ生成する。
   */
  parentMessageId?: string;
  signalType: SignalType;
  actorUserId: string;
  actorDisplayName: string;
  counterpartUserIds: string[];
  messageDate: string;
  rawReactionTypes: string[];
  /** AI分析へ渡す元テキスト（前処理・マスキング後にJOB-02側でセットする想定。ここでは未加工） */
  sourceText: string;
  hasKeyword: boolean;
  hasPositiveReaction: boolean;
  hasThreadReply: boolean;
  /**
   * 感謝の質（要件定義書9.1.3節）。効果・負担・学び・救済への言及があるか。
   * 「おかげで解決しました」のような具体的な裏付けを伴う感謝を、
   * 「資料ありがとうございます」のような受領の挨拶と区別するために使う。
   */
  gratitudeAspects: GratitudeAspect[];
  /**
   * 貢献のタイプ（要件定義書9.1.6節）。本人画面での内訳表示に使う。
   * 感謝されにくい貢献（相談対応・レビュー・知識共有）も可視化するための分類。
   */
  contributionType: ContributionType;
}

function getReactorIdentities(message: ChatMessage): { id: string; displayName: string }[] {
  return (message.reactions ?? [])
    .map((r) => r.user?.user)
    .filter((u): u is { id?: string | null; displayName?: string | null } => !!u?.id)
    .map((u) => ({ id: u.id as string, displayName: u.displayName ?? "" }));
}

function getPositiveReactorIds(message: ChatMessage, excludeUserId: string): string[] {
  const reactions = message.reactions ?? [];
  const positiveReactorIds = new Set<string>();
  for (const r of reactions) {
    const type = r.reactionType ?? "";
    const reactorId = r.user?.user?.id;
    if (containsPositiveReaction([type]) && reactorId && reactorId !== excludeUserId) {
      // 自分の投稿に自分でリアクションした場合は候補の相手として数えない（レビューで発見・修正）
      positiveReactorIds.add(reactorId);
    }
  }
  return [...positiveReactorIds];
}

/**
 * 1件のメッセージから、候補の種を0件以上生成する。
 *
 * 生成経路は2つのみ（基本設計書5.4節）：
 *   ① ポジティブリアクション経路：対象者＝投稿者、相手＝ポジティブリアクションを付けた全員
 *   ② メンション付き感謝メッセージ経路：メッセージが感謝キーワードを含み、かつメンションがある場合、
 *      メンションされた人ごとに対象者＝メンションされた人、相手＝投稿者、として1件ずつ生成
 *
 * 本文に氏名が書かれているだけでメンションがない場合は、どちらの経路にも該当しないため
 * 候補を生成しない（意図的な仕様。要件定義書FR-310）。
 *
 * 【スコープの境界】ゲストユーザーの除外（FR-107）はこの関数では行わない。ChatMessageの
 * from/mentions/reactionsにはゲストかどうかの情報が含まれておらず、M_USER.is_guestを
 * 参照する必要があるため。呼び出し側（JOB-02）で、このでcandidateSeedsをDBに登録する前に
 * actorUserId・counterpartUserIdsがゲストでないことをM_USERと突き合わせて確認すること。
 */
export function extractCandidateSeeds(
  message: ChatMessage,
  teamId: string,
  channelId: string,
  connectionId: string,
  /**
   * このメッセージが属するスレッドの親（ルート）メッセージID。
   * JOB-02が、最上位メッセージにはそのメッセージ自身のIDを、返信にはルートメッセージの
   * IDを渡す。渡されなかった場合は undefined のまま（推測で補完しない）。
   */
  parentMessageId?: string,
): CandidateSeed[] {
  const seeds: CandidateSeed[] = [];

  if (!message.id || !message.from?.user?.id || !message.createdDateTime) {
    return seeds; // 投稿者・日時が特定できないメッセージは扱わない（Bot投稿等はJOB-02の前段で除外済みの想定）
  }

  const plainText = extractPlainText(message);
  const messageDate = message.createdDateTime;
  const posterUserId = message.from.user.id;
  const posterDisplayName = message.from.user.displayName ?? "";

  // 信頼度判定用の3信号（基本設計書5.5節）。生成経路にかかわらずメッセージ単位で一度だけ計算する。
  // 感謝の言葉は「作業報告への返信」に書かれることが最も多い。
  // 親メッセージ本文だけを見ると、この最頻出パターン（報告→返信でお礼）で
  // 感謝シグナルを取りこぼし、本物の貢献が信頼度high に届かなくなる。
  // 返信本文も走査対象に含める。
  const replies = message.replies ?? [];
  const hasKeywordInBody = containsKeyword(plainText);
  // 返信本文も共通のextractPlainTextを通す。独自にタグ除去すると、
  // 引用の除外・HTMLエンティティの復元・改行の保持が効かなくなる
  const hasKeywordInReplies = replies.some((reply) => containsKeyword(extractPlainText(reply)));
  const hasKeyword = hasKeywordInBody || hasKeywordInReplies;
  const hasThreadReply = replies.length > 0;

  // 感謝の質は本文と返信を合わせて分析する。「おかげで助かりました」のような
  // 効果への言及は、返信側に書かれることが多いため。
  const replyTexts = replies.map((r) => extractPlainText(r));
  const combinedText = [plainText, ...replyTexts].join("\n");
  const { aspects: gratitudeAspects } = analyzeGratitudeQuality(combinedText);
  const repliesText = replyTexts.join("\n");

  // ① ポジティブリアクション経路（FR-302）
  //
  // 【誤帰属防止】リアクション経路は本来「対象者＝投稿者」を無条件に適用していたが、
  // 投稿内容が第三者の功績を報告しているだけの場合（「田中さんのおかげで〜」等）、
  // 投稿者に無関係な功績が付け替えられる誤帰属が発生することが判明した
  // （根本原因分析の結果）。本文が第三者への帰属を示す場合は
  // この経路での候補化自体を止める。第三者は本文中の氏名のみでメンションがないため、
  // FR-310により対象者にもできない（＝この場合はどちらの経路でも候補化されない）。
  const positiveReactorIds = getPositiveReactorIds(message, posterUserId);
  const hasPositiveReaction = positiveReactorIds.length > 0;
  const { isThirdPartyAttribution } = detectThirdPartyAttribution(plainText);
  if (hasPositiveReaction && !isThirdPartyAttribution) {
    seeds.push({
      connectionId,
      teamId,
      channelId,
      messageId: message.id,
      parentMessageId,
      signalType: "reaction",
      actorUserId: posterUserId,
      actorDisplayName: posterDisplayName,
      counterpartUserIds: positiveReactorIds,
      messageDate,
      rawReactionTypes: (message.reactions ?? []).map((r) => r.reactionType ?? "(unknown)"),
      sourceText: plainText,
      hasKeyword,
      hasPositiveReaction,
      hasThreadReply,
      gratitudeAspects,
      // リアクション経路では対象者＝投稿者。よって対象者の発言は本文、相手の発言は返信。
      // counterpartIsSubordinateは、組織関係を参照できるJOB-02側で上書きする想定
      // （この関数はメッセージ単体しか見ないため、上下関係を判定できない）。
      contributionType: classifyContributionType({
        actorText: plainText,
        counterpartText: repliesText,
        hasGratitude: hasKeyword,
        counterpartIsSubordinate: false,
      }),
    });
  }

  // ② メンション付き感謝メッセージ経路（FR-301 + FR-310）
  const mentionedUsers = (message.mentions ?? [])
    .map((m) => m.mentioned?.user)
    .filter((u): u is { id?: string | null; displayName?: string | null } => !!u?.id);

  // メンション経路は「このメッセージ自体が感謝を述べている」ことが条件のため、
  // 返信側のキーワードではなく本文中のキーワードのみで判定する
  // （返信に感謝があるからといって、親メッセージのメンション先が感謝されたとは限らない）。
  if (hasKeywordInBody && mentionedUsers.length > 0) {
    // 同一メッセージに複数メンションがある場合、メンション先ごとに別レコードを生成する。
    // これにより message_id 単独ではなく複合キー（message_id + actor_user_id + signal_type）
    // が一意キーとして必要になる（要件定義書FR-106・基本設計書6.2節と対応）。
    const seenActorIds = new Set<string>();
    for (const mentioned of mentionedUsers) {
      const actorUserId = mentioned.id as string;
      if (actorUserId === posterUserId) continue; // 自分を自分でメンションした場合は除外（レビューで発見・修正）
      if (seenActorIds.has(actorUserId)) continue; // 同一人物への複数メンションは1件に集約
      seenActorIds.add(actorUserId);

      seeds.push({
        connectionId,
        teamId,
        channelId,
        messageId: message.id,
        parentMessageId,
        signalType: "mention",
        actorUserId,
        actorDisplayName: mentioned.displayName ?? "",
        counterpartUserIds: [posterUserId],
        messageDate,
        rawReactionTypes: [],
        sourceText: plainText,
        hasKeyword,
        hasPositiveReaction,
        hasThreadReply,
        gratitudeAspects,
        // メンション経路では対象者＝メンションされた人であり、感謝を述べているのは投稿者。
        // この経路は感謝キーワードの存在が成立条件（FR-301）なので、必ずgratitudeになる。
        contributionType: classifyContributionType({
          actorText: "",
          counterpartText: plainText,
          hasGratitude: true,
          counterpartIsSubordinate: false,
        }),
      });
    }
  }

  // 「本文に氏名のみ（メンションなし）」は意図的に未実装（上記どちらの経路にも該当しないため自然に除外される）

  return seeds;
}

/** デバッグ・テスト用：getReactorIdentitiesを公開する（将来カウンターパート表示名の解決等に使う想定） */
export { getReactorIdentities };
