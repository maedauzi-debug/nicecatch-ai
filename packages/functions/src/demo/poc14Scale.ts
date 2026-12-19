/**
 * PoC-14 スケール検証：100/1,000/10,000件での実測。
 *
 * 【実測できること・できないこと】
 * 実測できる：メッセージ処理→候補抽出→信頼度算出、という機械的パイプラインの
 *   処理件数・処理時間・候補数（Azure接続不要のため実際に計算機上で実行できる）。
 * 実測できない：AI分析（JOB-03）の処理時間・呼び出し数・コスト（Azure OpenAI未接続のため）。
 *   この部分は「候補数×想定トークン数×公表単価」から後述のとおり試算するが、
 *   これは推測値であり実測値ではないことを明記する。
 *
 * 実行：npm run poc:14-scale --workspace=@nicecatch/functions
 */
import { generateSyntheticMessages } from "../lib/syntheticDataGenerator";
import { extractSeeds } from "../jobs/job02ProcessMessages";
import { createGuestUserChecker } from "../lib/guestFilter";
import { calculateConfidence } from "../lib/confidenceCalculator";

const guestChecker = createGuestUserChecker([]);

function runScale(totalMessages: number, seed: number) {
  const messages = generateSyntheticMessages({
    totalMessages,
    signalRatio: 0.08,
    reactionRatio: 0.5,
    seed,
  });

  const t0 = Date.now();
  const result = extractSeeds({
    connectionId: "demo-connection",
    messages,
    teamId: "scale-team",
    channelId: "scale-channel",
    guestChecker,
  });
  const extractionMs = Date.now() - t0;

  const t1 = Date.now();
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  for (const s of result.seeds) {
    const c = calculateConfidence(s);
    if (c === "high") highCount += 1;
    else if (c === "medium") mediumCount += 1;
    else lowCount += 1;
  }
  const confidenceMs = Date.now() - t1;

  return {
    totalMessages,
    candidateCount: result.seeds.length,
    highCount,
    mediumCount,
    lowCount,
    extractionMs,
    confidenceMs,
    totalMs: extractionMs + confidenceMs,
  };
}

const ESTIMATED_TOKENS_PER_CANDIDATE = 800;
const ESTIMATED_COST_PER_1K_TOKENS_JPY = 2.3;
const ESTIMATED_SECONDS_PER_AI_CALL = 3;

function main(): void {
  console.log("=".repeat(78));
  console.log("PoC-14 スケール検証（実測：候補抽出パイプライン／推測：AI分析部分）");
  console.log("=".repeat(78));

  const scales = [100, 1000, 10000];
  const results = scales.map((n) => runScale(n, 42));

  console.log("\n【実測】機械的パイプライン（候補抽出・信頼度算出）\n");
  console.log("件数      候補化    high   medium   low   処理時間");
  for (const r of results) {
    console.log(
      `${String(r.totalMessages).padStart(6)}件  ` +
        `${String(r.candidateCount).padStart(6)}件  ` +
        `${String(r.highCount).padStart(4)}件  ` +
        `${String(r.mediumCount).padStart(6)}件  ` +
        `${String(r.lowCount).padStart(4)}件  ` +
        `${r.totalMs}ms`,
    );
  }

  console.log(
    "\n※ 処理時間は実測値。Azureのネットワーク往復を含まない、純粋なローカル計算のみの時間である。\n" +
      "  実運用ではAI分析（JOB-03、ネットワーク呼び出し）が支配的になり、この数値は無視できるほど小さい。",
  );

  console.log("\n" + "-".repeat(78));
  console.log("【推測】AI分析部分の試算（実測ではない。Azure未接続のため）");
  console.log("-".repeat(78));

  for (const r of results) {
    const estimatedTokens = r.candidateCount * ESTIMATED_TOKENS_PER_CANDIDATE;
    const estimatedCostJpy = Math.round(
      (estimatedTokens / 1000) * ESTIMATED_COST_PER_1K_TOKENS_JPY,
    );
    const estimatedSeqSeconds = r.candidateCount * ESTIMATED_SECONDS_PER_AI_CALL;
    const parallelism = 3;
    const estimatedParallelSeconds = Math.ceil(estimatedSeqSeconds / parallelism);

    console.log(`\n${r.totalMessages}件投入時：`);
    console.log(`  AI呼び出し数（推定）　　：${r.candidateCount}回（＝候補化された全件）`);
    console.log(`  推定トークン数　　　　　：約${estimatedTokens.toLocaleString()}トークン`);
    console.log(`  推定コスト　　　　　　　：約${estimatedCostJpy.toLocaleString()}円`);
    console.log(
      `  推定処理時間（並列度${parallelism}）：約${Math.round(estimatedParallelSeconds / 60)}分` +
        `（逐次なら約${Math.round(estimatedSeqSeconds / 60)}分）`,
    );
  }

  console.log(
    "\n※ 上記はaiPrompt.tsの実文字数と一般的なAPI単価から機械的に算出した概算であり、\n" +
      "  実測値ではない。実際のトークン数・レイテンシ・単価はPoC-08で実測すること。\n" +
      "  推測値を実測値として扱ってはならないという指示に従い、明確に区別して報告する。",
  );

  console.log("\n" + "-".repeat(78));
  console.log("人間確認負担の規模別推計");
  console.log("-".repeat(78));
  for (const r of results) {
    const perDay = r.highCount / 30;
    console.log(
      `${r.totalMessages}件/月 → 月間表示件数${r.highCount}件（1日あたり約${perDay.toFixed(1)}件）`,
    );
  }
}

main();
