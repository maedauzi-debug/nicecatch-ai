/**
 * Claude API 実証検証環境：疎通確認用の最小スクリプト。
 * NiceCatch本体（jobs/repositories等）とは独立した検証専用スクリプト。
 * 既存のclaudeApiClient.tsのAPI呼び出しロジックを再利用し、重複実装しない。
 *
 * 【目的】Claude APIへ1回だけリクエストを送り、接続・認証・レスポンス形式を確認する。
 *
 * 【セキュリティ】
 * - APIキーは環境変数 ANTHROPIC_API_KEY からのみ読み取る（ハードコード・生成・推測禁止）
 * - APIキー自体は一切ログに出力しない
 * - レスポンス全文もログに出力しない（トークン数・summaryの先頭のみ表示）
 * - maxRetries: 0 を明示指定し、claudeApiClient.ts既定のリトライ（既定3回）を無効化。
 *   このスクリプトは実行するとHTTPリクエストを最大1回だけ発行する。
 *
 * 【ドライラン】
 * ANTHROPIC_API_KEYが未設定、または引数に --dry-run を指定した場合、
 * 実際のfetch呼び出しは一切行わず、構成の確認のみ行う。
 *
 * 実行方法：
 *   ドライラン： npm run demo:claude-check -- --dry-run
 *   実API呼び出し： ANTHROPIC_API_KEY="実際のキー" npm run demo:claude-check
 */
import { analyzeCandidateWithClaude, getClaudeApiKeyFromEnv } from "../lib/claudeApiClient";

const apiKey = getClaudeApiKeyFromEnv();
const DRY_RUN = process.argv.includes("--dry-run") || !apiKey;

const SAMPLE_INPUT = {
  actorDisplayName: "テスト太郎",
  sourceText: "障害の原因を切り分けて復旧させました。皆さんのおかげです、ありがとうございました。",
};

const MODEL = "claude-sonnet-4-6";

async function main(): Promise<void> {
  console.log("=== Claude API 疎通確認（1回のみ呼び出し。NiceCatch本体とは独立） ===");
  console.log(`実行モード: ${DRY_RUN ? "ドライラン（実API呼び出しなし）" : "実API呼び出し"}`);
  console.log(`APIキー: ${apiKey ? "環境変数から検出（値は表示しません）" : "未設定"}`);
  console.log(`使用モデル: ${MODEL}`);
  console.log(`最大リトライ回数: 0（このスクリプトでは常にリトライを無効化）`);

  if (DRY_RUN) {
    console.log("");
    console.log("--- ドライラン結果 ---");
    console.log("送信予定の入力（サンプル、実データではない）:");
    console.log(JSON.stringify(SAMPLE_INPUT, null, 2));
    console.log("");
    console.log("実際のfetch呼び出しは行っていません。呼び出し回数：0");
    console.log(
      "ANTHROPIC_API_KEYを環境変数として設定し、--dry-runを外して再実行すると、実際に1回だけAPIを呼びます。",
    );
    return;
  }

  console.log("");
  console.log("実際にClaude APIを1回呼び出します...");
  const result = await analyzeCandidateWithClaude(
    { apiKey: apiKey as string, model: MODEL, maxRetries: 0 },
    SAMPLE_INPUT,
  );
  console.log("呼び出し回数：1（完了）");

  console.log("");
  console.log("--- 結果 ---");
  if (result.ok) {
    console.log("成功");
    console.log("入力トークン数:", result.usage?.inputTokens ?? "不明");
    console.log("出力トークン数:", result.usage?.outputTokens ?? "不明");
    console.log(
      "summary（先頭50文字のみ表示）:",
      typeof result.output.summary === "string"
        ? result.output.summary.slice(0, 50)
        : "(不明な形式)",
    );
  } else {
    console.log("失敗");
    console.log("種別:", result.kind);
    console.log("理由（APIキーは含まれません）:", result.reason);
  }
}

main().catch((err: unknown) => {
  console.error(
    "予期しないエラーが発生しました:",
    err instanceof Error ? err.message : String(err),
  );
  process.exitCode = 1;
});
