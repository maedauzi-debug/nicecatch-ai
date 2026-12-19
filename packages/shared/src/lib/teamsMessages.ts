/**
 * Teamsチャネルメッセージの取得ロジック（poc／functionsパッケージから共通利用）。
 * 対応：基本設計書 4.2節（JOB-01仕様）
 */
import type { Client } from "@microsoft/microsoft-graph-client";
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import { withThrottleRetry } from "./graphClient";
import type { AccessScopeChecker } from "./accessScope";
import { logger } from "./logger";
import { sleep } from "./asyncUtil";

/**
 * Graph APIのチャネルメッセージ関連エンドポイントは、1アプリ・1テナントあたり
 * 毎秒1リクエストが上限（要件定義書 8.4節）。withThrottleRetryは429が返ってきた
 * "後"にリトライするだけなので、それだけでは基本設計書4.2節が求める
 * 「事前に間隔を空ける」制御にならない。呼び出し間に最低限の間隔を強制する。
 */
const MIN_REQUEST_INTERVAL_MS = 1100; // 1秒 + 安全マージン
let lastRequestAt = 0;

async function waitForRateLimit(): Promise<void> {
  const elapsed = Date.now() - lastRequestAt;
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    await sleep(MIN_REQUEST_INTERVAL_MS - elapsed);
  }
  lastRequestAt = Date.now();
}

/**
 * Graph API /teams/{id}/channels/{id}/messages のレスポンス形状
 * （このJOBが必要とする最小限のフィールドのみ）
 */
interface GraphMessagePage {
  value: ChatMessage[];
  "@odata.nextLink"?: string;
}

/**
 * 取得期間の範囲指定。半開区間 [start, end)（人間判断により確定）。
 * startは含み、endは含まない。
 */
export interface FetchPeriod {
  /** ISO 8601文字列。この日時以降のメッセージを対象とする（含む） */
  start: string;
  /** ISO 8601文字列。この日時より前のメッセージを対象とする（含まない） */
  end: string;
}

/**
 * メッセージ一覧を、指定期間（半開区間 [start, end)）でクライアント側に絞り込む。
 * createdDateTimeがperiod.start以上・period.end未満のものだけを残す。
 * createdDateTimeを持たないメッセージは対象外とする。
 */
export function filterMessagesByPeriod(
  messages: readonly ChatMessage[],
  period: FetchPeriod,
): ChatMessage[] {
  return messages.filter((m) => {
    if (!m.createdDateTime) return false;
    return m.createdDateTime >= period.start && m.createdDateTime < period.end;
  });
}

/**
 * 指定チャネルの親メッセージを、ページングを辿って全件取得し、各メッセージに
 * スレッド返信を `replies` フィールドとして結合して返す。
 *
 * 【ページング（人間判断により確定）】@odata.nextLinkが存在する限り次ページを
 * 取得し続け、対象期間内のメッセージを取得可能な限り全件取得する。取得件数による
 * 構造的なデータ欠落を許容しないという実装方針として確定されたもの。
 *
 * 【取得期間（人間判断により確定）】periodを指定した場合、全ページ取得後に
 * message.createdDateTimeがperiod.start以上・period.end未満のものだけに絞り込む。
 * Graph APIの現行エンドポイント（/teams/{id}/channels/{id}/messages）は$filterを
 * サポートせず（Microsoft公式ドキュメントで確認済み）、かつレスポンスの順序は
 * 日時でソートされている保証がないため、サーバー側の絞り込みや途中打ち切りは行わず、
 * 全件取得後にクライアント側で絞り込む。periodを省略した場合は従来通り全件を返す
 * （既存呼び出し元との互換性維持）。
 *
 * @param accessScope - FR-109の許可リスト検証器。呼び出し元（poc/functions）が
 *   自分の設定源から作って渡す。
 *
 * 注意：メッセージ数が多いチャネルでは、返信取得のたびにAPI呼び出しが発生し、
 * かつ1秒間隔のレート制御がかかるため相応の時間がかかる（100件なら約2分弱）。
 * ページングにより、メッセージ数の多いチャネルではさらに時間がかかる。
 */
export async function fetchChannelMessagesWithReplies(
  client: Client,
  accessScope: AccessScopeChecker,
  teamId: string,
  channelId: string,
  top = 50,
  period?: FetchPeriod,
): Promise<ChatMessage[]> {
  accessScope.assertChannelAllowed(teamId, channelId); // FR-109：許可リスト外なら例外でここで止まる

  let messages: ChatMessage[] = [];

  await waitForRateLimit();
  let page: GraphMessagePage = await withThrottleRetry(() =>
    client.api(`/teams/${teamId}/channels/${channelId}/messages`).top(top).get(),
  );

  for (;;) {
    messages.push(...(page.value ?? []));

    const nextLink = page["@odata.nextLink"];
    if (!nextLink) break;

    await waitForRateLimit();
    page = await withThrottleRetry(() => client.api(nextLink).get());
  }

  if (period) {
    messages = filterMessagesByPeriod(messages, period);
  }

  logger.debug(`親メッセージを${messages.length}件取得しました`, { teamId, channelId });

  for (const message of messages) {
    if (!message.id) continue;
    await waitForRateLimit();
    const repliesResponse = await withThrottleRetry(() =>
      client.api(`/teams/${teamId}/channels/${channelId}/messages/${message.id}/replies`).get(),
    );
    message.replies = repliesResponse.value ?? [];
  }

  return messages;
}

/**
 * HTMLエンティティを元の文字へ戻す。
 * Teamsのメッセージ本文はHTML形式で返るため、記号類がエンティティ化されている。
 * 変換しないと「&amp;」「&lt;」といった文字列がそのままAIへ渡り、不自然な入力になる。
 */
function decodeHtmlEntities(text: string): string {
  return (
    text
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll("&apos;", "'")
      .replaceAll("&nbsp;", " ")
      // &amp; は最後に処理する。先に処理すると「&amp;lt;」が「<」まで復元されてしまう
      .replaceAll("&amp;", "&")
  );
}

/**
 * メッセージ本文からHTMLタグを除去したプレーンテキストを返す。
 *
 * 【改行の保持】ブロック要素や<br>を単に削除すると、行が繋がって
 * 「1行目2行目」のようになり、AIが文の区切りを誤読する。
 * これらのタグは改行に置き換えてから、残りのタグを除去する。
 *
 * 【HTMLエンティティ】記号類がエンティティ化されたままだとAIへの入力が
 * 不自然になるため、元の文字へ戻す。
 */
export function extractPlainText(message: ChatMessage): string {
  const html = message.body?.content ?? "";

  // 引用部分（他人の発言の再掲）を除去する。
  // Teamsの「引用して返信」はblockquoteで表現される。これを残すと、引用された
  // 他人の感謝表現を、引用した本人の発言として誤って拾ってしまう
  // （「対応ありがとうございました」を引用して「承知しました」と返した場合、
  // 引用者が感謝を述べたことになってしまう）。
  const withoutQuotes = html.replace(/<blockquote[\s\S]*?<\/blockquote>/gi, " ");

  const withLineBreaks = withoutQuotes
    // 改行を意味するタグを改行文字に置き換える
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n");

  const withoutTags = withLineBreaks.replace(/<[^>]+>/g, "");

  return (
    decodeHtmlEntities(withoutTags)
      // 3行以上の連続した空行は2行にまとめる（無駄なトークン消費を避ける）
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

/** メッセージに付与されたリアクションのreactionType一覧を返す */
export function extractReactionTypes(message: ChatMessage): string[] {
  return (message.reactions ?? []).map((r) => r.reactionType ?? "(unknown)");
}
