/**
 * PoC-02：リアクション種別の実際の戻り値確認。
 * 対応：PoC計画書 PoC-02（3節）、要件定義書 9.1節
 *
 * 背景：Microsoft Graphの公式スキーマ（chatMessageReaction）でreactionTypeとして
 * 明記されているのはlike/angry/sad/laugh/heart/surprisedの6種類だが、公式ドキュメントの
 * 型定義コメントには「Unicode文字も値として使われる」とも書かれている。つまり、
 * Teams UI上の拡張絵文字（🙏 🎉 等）が実際にどんな文字列で返ってくるかは
 * 公式ドキュメントだけでは断定できず、実機での確認が必要。
 *
 * 実行方法：
 *   1. 検証用チャネルに投稿し、以下のリアクションを1つずつ付与する：
 *      👍(like) ❤️(heart) 😆(laugh) 😮(surprised) 😢(sad) 😠(angry)
 *      および拡張絵文字から2〜3種（🙏 🎉 など）
 *   2. npm run poc:02
 *
 * 判定基準（PoC計画書 3節）：
 *   6種の基本リアクションについては値を確定させる。拡張絵文字については
 *   「対応可否」を判定し、対応不可の場合は要件定義書9.1節の「要検証」区分から除外する。
 */
import {
  getGraphClient,
  createAccessScopeChecker,
  fetchChannelMessagesWithReplies,
  extractPlainText,
  extractReactionTypes,
  GRAPH_BASE_REACTION_TYPES,
  logger,
  setLogLevel,
} from "@nicecatch/shared";
import { loadPocEnv } from "../config/env";
import { writePocResult } from "../lib/pocOutput";

interface ReactionObservation {
  messageBodyPreview: string;
  reactionType: string;
  isKnownBaseType: boolean;
}

async function main(): Promise<void> {
  const env = loadPocEnv();
  setLogLevel(env.logLevel);

  const client = getGraphClient(env.credentials);
  const accessScope = createAccessScopeChecker(env.allowlist);

  logger.info("PoC-02を開始します", { teamId: env.pocTeamId, channelId: env.pocChannelId });

  const messages = await fetchChannelMessagesWithReplies(
    client,
    accessScope,
    env.pocTeamId,
    env.pocChannelId,
  );

  const observations: ReactionObservation[] = [];
  for (const message of messages) {
    const reactionTypes = extractReactionTypes(message);
    for (const reactionType of reactionTypes) {
      observations.push({
        messageBodyPreview: extractPlainText(message).slice(0, 40),
        reactionType,
        isKnownBaseType: (GRAPH_BASE_REACTION_TYPES as readonly string[]).includes(reactionType),
      });
    }
  }

  if (observations.length === 0) {
    console.log(
      "リアクション付きメッセージが見つかりませんでした。検証用チャネルにリアクションを付与してから再実行してください。",
    );
    return;
  }

  console.log("\n=== PoC-02 観測結果 ===\n");
  console.table(observations);

  const distinctTypes = [...new Set(observations.map((o) => o.reactionType))];
  const confirmed = distinctTypes.filter((t) =>
    (GRAPH_BASE_REACTION_TYPES as readonly string[]).includes(t),
  );
  const unexpected = distinctTypes.filter(
    (t) => !(GRAPH_BASE_REACTION_TYPES as readonly string[]).includes(t),
  );

  console.log("\n=== 判定 ===");
  console.log(`公式スキーマの基本6種のうち確認できたもの: ${confirmed.join(", ") || "(なし)"}`);
  console.log(
    `基本6種以外で観測された値（拡張絵文字等。Unicode文字列や"custom"等が入る想定）: ${
      unexpected.join(", ") || "(なし)"
    }`,
  );
  console.log(
    "\n次のアクション：この結果を要件定義書9.1節の「確認済み」「要検証」区分の更新に反映し、" +
      "packages/shared/src/config/keywords.ts の setExtractionConfig() で実測値を設定するか、既定値を更新すること。",
  );

  writePocResult("poc02", {
    executedAt: new Date().toISOString(),
    teamId: env.pocTeamId,
    channelId: env.pocChannelId,
    observations,
    confirmed,
    unexpected,
  });
}

main().catch((err) => {
  logger.error("PoC-02の実行中にエラーが発生しました", {
    message: err instanceof Error ? err.message : String(err),
  });
  process.exitCode = 1;
});
