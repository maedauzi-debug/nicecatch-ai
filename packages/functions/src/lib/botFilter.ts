/**
 * Bot・システムメッセージの除外（FR-104）。
 * 対応：要件定義書 FR-104、基本設計書 4.2節（JOB-02 処理1：除外）
 *
 * 【なぜ重要か】Botの投稿やシステム通知を候補にしてしまうと、人間の貢献ではないものが
 * 「見つかった行動」として本人・管理者に提示される。これは情報の質を直接損なうだけでなく、
 * 「このツールは的外れなものを拾ってくる」という不信感につながり、ツール全体の価値を落とす。
 *
 * 【判定方法】Microsoft Graphの型定義（@microsoft/microsoft-graph-types）に基づき、
 * 以下2つの観点で判定する。
 *   ① from.application が存在する → Botやアプリからの投稿
 *   ② messageType が "message" 以外 → systemEventMessage（メンバー参加通知等）、
 *      chatEvent、typing 等のシステム由来メッセージ
 *
 * messageTypeが未設定（undefined）の場合は、通常のメッセージとして扱う。Graph APIの
 * レスポンスで省略されるケースを考慮し、判定不能なものを一律で除外して取りこぼすより、
 * 後続のキーワード・リアクションフィルタに委ねる方が安全なため。
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";

/**
 * メッセージがBot・システム由来かどうかを判定する。
 * trueの場合、候補抽出の対象から除外すべき。
 */
export function isBotOrSystemMessage(message: ChatMessage): boolean {
  // ① アプリケーション（Bot）からの投稿
  if (message.from?.application) return true;

  // ② システムイベント等、通常のメッセージ以外
  const messageType = message.messageType;
  if (messageType !== undefined && messageType !== "message") return true;

  return false;
}

/** Bot・システムメッセージを除外したメッセージ配列を返す */
export function filterOutBotAndSystemMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  return messages.filter((message) => !isBotOrSystemMessage(message));
}
