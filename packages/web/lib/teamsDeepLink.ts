/**
 * Teamsディープリンクの生成（FR-405：元メッセージへのリンクを表示し、事実確認できるように
 * する。優先度「必須」）。
 *
 * 【URL形式の出典】Microsoft Learn「Deep link to a Teams chat」（2026-03-26更新）
 * https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/deep-link-teams
 * 「Deep link to navigate to channel conversation」節：
 *   https://teams.microsoft.com/l/message/<channelId>/<messageId>
 *     ?tenantId=<tenantId>&groupId=<groupId>&parentMessageId=<parentMessageId>
 *     &teamName=<teamName>&channelName=<channelName>&createdTime=<createdTime>
 * 同節の例では、最上位メッセージの messageId と parentMessageId が同値になっている。
 *
 * 【値の取得元（すべて実データ。推測値・固定値は使わない）】
 *   channelId       … T_CANDIDATE.channel_id
 *   messageId       … T_CANDIDATE.message_id
 *   groupId         … T_CANDIDATE.team_id（Microsoft GraphのTeam IDはM365グループIDと同一）
 *   parentMessageId … T_CANDIDATE.parent_message_id
 *   tenantId        … M_CONNECTION.external_tenant_id（Connectionコンテキストが保持する値）
 *
 * 【生成しない条件】上記5つのうち1つでも欠ければ undefined を返し、画面はリンクを
 * 表示しない。欠けた値を推測で補ったり、固定値で埋めたりはしない。
 * teamName・channelName・createdTime は任意パラメータであり、確実な取得元が無いため
 * 付与しない（付けないこと自体はLearnの形式に反しない）。
 *
 * 【UNKNOWN：返信メッセージのリンクの実機挙動】Learnには「最上位メッセージと返信で
 * 遷移結果がどう異なるか」の記載がない。返信由来の候補について、リンクがスレッドの
 * ルートを開くのか返信そのものを選択状態で開くのかは、実機で確認するまで不明である。
 * リンクのパラメータ自体は実データのみで構成しているため誤ったIDは含まれないが、
 * 遷移先の見え方は未確認事項として扱う。
 */

/** ディープリンクの生成に必要な値（1つでも欠ければリンクを作らない） */
export interface TeamsMessageDeepLinkParams {
  tenantId?: string;
  /** Team ID（= M365グループID）。Learnのパラメータ名は groupId */
  teamId?: string;
  channelId?: string;
  messageId?: string;
  parentMessageId?: string;
}

const TEAMS_MESSAGE_DEEP_LINK_BASE = "https://teams.microsoft.com/l/message";

function nonEmpty(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Teamsのチャネルメッセージへのディープリンクを組み立てる。
 * 必須値が揃わない場合は undefined を返す（呼び出し側はリンクを表示しない）。
 */
export function buildTeamsMessageDeepLink(params: TeamsMessageDeepLinkParams): string | undefined {
  const tenantId = nonEmpty(params.tenantId);
  const groupId = nonEmpty(params.teamId);
  const channelId = nonEmpty(params.channelId);
  const messageId = nonEmpty(params.messageId);
  const parentMessageId = nonEmpty(params.parentMessageId);

  if (!tenantId || !groupId || !channelId || !messageId || !parentMessageId) {
    return undefined;
  }

  // パス部分・クエリ部分ともエンコードする。channelIdは "19:xxx@thread.tacv2" のように
  // ':' と '@' を含むため、エンコードしないとURLとして壊れる。
  const path = `${TEAMS_MESSAGE_DEEP_LINK_BASE}/${encodeURIComponent(channelId)}/${encodeURIComponent(messageId)}`;
  const query = [
    `tenantId=${encodeURIComponent(tenantId)}`,
    `groupId=${encodeURIComponent(groupId)}`,
    `parentMessageId=${encodeURIComponent(parentMessageId)}`,
  ].join("&");

  return `${path}?${query}`;
}
