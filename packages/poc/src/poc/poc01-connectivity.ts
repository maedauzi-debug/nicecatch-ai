/**
 * PoC-01：Graph APIによるチャネルメッセージ・返信・リアクションの取得確認。
 * 対応：PoC計画書 PoC-01（3節）
 *
 * 実行方法：
 *   1. .env を作成し、AZURE_TENANT_ID / AZURE_CLIENT_ID / AZURE_CLIENT_SECRET /
 *      POC_TEAM_ID / POC_CHANNEL_ID を設定する
 *   2. 検証用チャネルに、感謝キーワード・リアクション・返信を含むテスト投稿を
 *      あらかじめ用意する（要件定義書 9.1節のパターンを参照）
 *   3. npm run poc:01
 *
 * 確認すること（PoC計画書 3節）：
 *   ① メッセージ本文・投稿者・日時が取得できるか
 *   ② スレッド返信の親子関係が取得できるか
 *   ③ リアクションのreactionTypeフィールドに何が入るか（詳細はPoC-02で深掘り）
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import {
  getGraphClient,
  withThrottleRetry,
  createAccessScopeChecker,
  fetchChannelMessagesWithReplies,
  extractPlainText,
  extractReactionTypes,
  logger,
  setLogLevel,
} from "@nicecatch/shared";
import { loadPocEnv } from "../config/env";
import { writePocResult } from "../lib/pocOutput";

interface MessageSummary {
  id: string;
  from: string | undefined;
  createdDateTime: string | undefined;
  bodyPreview: string;
  replyCount: number;
  reactionTypes: string[];
}

function summarize(message: ChatMessage): MessageSummary {
  return {
    id: message.id ?? "(no id)",
    from: message.from?.user?.displayName ?? undefined,
    createdDateTime: message.createdDateTime ?? undefined,
    bodyPreview: extractPlainText(message).slice(0, 60),
    replyCount: message.replies?.length ?? 0,
    reactionTypes: extractReactionTypes(message),
  };
}

async function main(): Promise<void> {
  const env = loadPocEnv();
  setLogLevel(env.logLevel);

  const client = getGraphClient(env.credentials);
  const accessScope = createAccessScopeChecker(env.allowlist);

  logger.info("PoC-01を開始します", { teamId: env.pocTeamId, channelId: env.pocChannelId });

  // ① チーム情報の取得確認
  accessScope.assertTeamAllowed(env.pocTeamId); // FR-109
  const team = await withThrottleRetry(() => client.api(`/teams/${env.pocTeamId}`).get());
  logger.info("チーム情報を取得しました", { displayName: team.displayName });

  // ② チャネル情報の取得確認
  accessScope.assertChannelAllowed(env.pocTeamId, env.pocChannelId); // FR-109
  const channel = await withThrottleRetry(() =>
    client.api(`/teams/${env.pocTeamId}/channels/${env.pocChannelId}`).get(),
  );
  logger.info("チャネル情報を取得しました", { displayName: channel.displayName });

  // ③④ メッセージ・返信の取得
  const messages = await fetchChannelMessagesWithReplies(
    client,
    accessScope,
    env.pocTeamId,
    env.pocChannelId,
  );
  logger.info(`親メッセージを${messages.length}件取得しました`);

  const summaries = messages.map(summarize);
  const allReactionTypes = new Set(summaries.flatMap((s) => s.reactionTypes));

  console.log("\n=== PoC-01 結果サマリー ===\n");
  console.table(
    summaries.map((s) => ({
      id: s.id.slice(0, 12) + "...",
      from: s.from ?? "(不明)",
      createdDateTime: s.createdDateTime,
      bodyPreview: s.bodyPreview,
      replyCount: s.replyCount,
      reactionTypes: s.reactionTypes.join(", ") || "(なし)",
    })),
  );

  console.log("\n観測されたreactionTypeの値一覧（PoC-02で詳細検証）:");
  console.log([...allReactionTypes].join(", ") || "(リアクション付きメッセージなし)");

  console.log("\n=== 判定基準チェック（PoC計画書 3節） ===");
  const hasBody = summaries.some((s) => s.bodyPreview.length > 0);
  const hasReplies = summaries.some((s) => s.replyCount > 0);
  const hasReactions = allReactionTypes.size > 0;
  console.log(`① 本文・投稿者・日時が取得できたメッセージがある: ${hasBody ? "OK" : "要確認"}`);
  console.log(
    `② スレッド返信が取得できたメッセージがある: ${hasReplies ? "OK" : "要確認（返信付きの投稿を用意したか確認）"}`,
  );
  console.log(
    `③ リアクション付きメッセージがある: ${hasReactions ? "OK" : "要確認（リアクション付きの投稿を用意したか確認）"}`,
  );

  writePocResult("poc01", {
    executedAt: new Date().toISOString(),
    teamId: env.pocTeamId,
    channelId: env.pocChannelId,
    messageCount: messages.length,
    observedReactionTypes: [...allReactionTypes],
    checks: { hasBody, hasReplies, hasReactions },
    summaries,
  });
}

main().catch((err) => {
  logger.error("PoC-01の実行中にエラーが発生しました", {
    message: err instanceof Error ? err.message : String(err),
  });
  process.exitCode = 1;
});
