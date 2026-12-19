/**
 * PoC-13：比較対象との性能比較（監査項目E・C）。
 *
 * 【なぜ必要か】NiceCatch単体の数値だけでは「この仕組みに意味があるのか」に答えられない。
 * 「単純にキーワードで検索するだけで十分ではないか」という問いに対して、
 * 数値で示せなければ、複雑な実装を維持する根拠がない。
 *
 * 【比較の3水準】
 *   ①単純キーワード検索：感謝キーワードを含むメッセージをすべて拾う（下限）
 *   ②NiceCatch：実装されている全ルールを適用
 *   ③理想的なLLM全文分析：上限のベンチマーク（※未接続のため本スクリプトでは測定不可）
 *
 * ③はNiceCatchの代替ではない。NiceCatchはメッセージ単位でしか判定しないのに対し、
 * ③は全データを横断して読める。両者は本質的に別物であり、
 * ③はあくまで「理論上どこまで拾えるか」の目安として使う。
 *
 * 【評価指標】Accuracyのみでの評価は誤解を招く。ノイズが多いデータでは
 * 「何も拾わない」だけで高いAccuracyが出るため、Precision / Recall / F1 を算出する。
 *
 * 実行：npm run poc:13 --workspace=@nicecatch/functions
 */
import { containsKeyword, extractPlainText } from "@nicecatch/shared";
import { extractSeeds } from "../jobs/job02ProcessMessages";
import { createGuestUserChecker } from "../lib/guestFilter";
import { calculateConfidence } from "../lib/confidenceCalculator";
import { allCases as trapCases } from "./trapDataset";

const TEAM_ID = "poc-team";
const CHANNEL_ID = "poc-channel";
const guestChecker = createGuestUserChecker([]);

interface Metrics {
  truePositive: number;
  falsePositive: number;
  falseNegative: number;
  trueNegative: number;
  precision: number;
  recall: number;
  f1: number;
  accuracy: number;
}

function computeMetrics(predictions: { predicted: boolean; actual: boolean }[]): Metrics {
  const tp = predictions.filter((p) => p.predicted && p.actual).length;
  const fp = predictions.filter((p) => p.predicted && !p.actual).length;
  const fn = predictions.filter((p) => !p.predicted && p.actual).length;
  const tn = predictions.filter((p) => !p.predicted && !p.actual).length;

  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const accuracy = predictions.length > 0 ? (tp + tn) / predictions.length : 0;

  return {
    truePositive: tp,
    falsePositive: fp,
    falseNegative: fn,
    trueNegative: tn,
    precision: Math.round(precision * 100),
    recall: Math.round(recall * 100),
    f1: Math.round(f1 * 100),
    accuracy: Math.round(accuracy * 100),
  };
}

function printMetrics(label: string, m: Metrics): void {
  console.log(`\n【${label}】`);
  console.log(`  正しく拾えた（TP）      ：${m.truePositive}件`);
  console.log(`  誤って拾った（FP）      ：${m.falsePositive}件`);
  console.log(`  拾い逃した（FN）        ：${m.falseNegative}件`);
  console.log(`  正しく除外した（TN）    ：${m.trueNegative}件`);
  console.log(`  Precision（拾ったものの正確さ）：${m.precision}%`);
  console.log(`  Recall（拾うべきものの網羅率）：${m.recall}%`);
  console.log(`  F1                            ：${m.f1}%`);
  console.log(`  Accuracy（参考値）            ：${m.accuracy}%`);
}

function main(): void {
  console.log("=".repeat(74));
  console.log("PoC-13：比較対象との性能比較");
  console.log("=".repeat(74));
  console.log(
    "\n※ Accuracyは参考値。ノイズが多いデータでは「何も拾わない」だけで高く出るため、\n" +
      "  Precision / Recall / F1 で判断すること。\n",
  );

  // --- ①単純キーワード検索 ---
  // 感謝キーワードを含むメッセージをすべて候補とする、最も素朴な方式
  const keywordPredictions = trapCases.map((tc) => {
    const text = extractPlainText(tc.message);
    const replyTexts = (tc.message.replies ?? []).map((r) => extractPlainText(r));
    const combined = [text, ...replyTexts].join("\n");
    return { predicted: containsKeyword(combined), actual: tc.shouldBeCandidate };
  });

  // --- ②NiceCatch（全ルール適用） ---
  const niceCatchPredictions = trapCases.map((tc) => {
    const result = extractSeeds({
      connectionId: "demo-connection",
      messages: [tc.message],
      teamId: TEAM_ID,
      channelId: CHANNEL_ID,
      guestChecker,
    });
    return { predicted: result.seeds.length > 0, actual: tc.shouldBeCandidate };
  });

  // --- ②'NiceCatch（初期運用：信頼度highのみ表示） ---
  // 実際に人が目にするのはこの範囲。運用上の体感精度はここで決まる
  const displayedPredictions = trapCases.map((tc) => {
    const result = extractSeeds({
      connectionId: "demo-connection",
      messages: [tc.message],
      teamId: TEAM_ID,
      channelId: CHANNEL_ID,
      guestChecker,
    });
    const seed = result.seeds[0];
    const displayed = seed !== undefined && calculateConfidence(seed) === "high";
    return { predicted: displayed, actual: tc.shouldBeCandidate };
  });

  const kw = computeMetrics(keywordPredictions);
  const nc = computeMetrics(niceCatchPredictions);
  const disp = computeMetrics(displayedPredictions);

  printMetrics("① 単純キーワード検索（下限）", kw);
  printMetrics("② NiceCatch（候補化された全件）", nc);
  printMetrics("②' NiceCatch（信頼度highのみ＝実際に画面に出る範囲）", disp);

  // --- 比較 ---
  console.log("\n" + "-".repeat(74));
  console.log("① と ② の比較");
  console.log("-".repeat(74));
  console.log(`  誤検知の削減：${kw.falsePositive}件 → ${nc.falsePositive}件`);
  console.log(`  Precision   ：${kw.precision}% → ${nc.precision}%`);
  console.log(`  Recall      ：${kw.recall}% → ${nc.recall}%`);

  const precisionGain = nc.precision - kw.precision;
  const recallLoss = kw.recall - nc.recall;

  console.log("\n  解釈：");
  if (precisionGain > 0) {
    console.log(
      `    NiceCatchの各種ルール（引用除外・Bot除外・自己リアクション除外等）により、\n` +
        `    誤検知が減り Precision が ${precisionGain}ポイント向上している。`,
    );
  } else if (precisionGain === 0) {
    console.log(
      "    Precisionに差がない。このデータセットでは、NiceCatchの追加ルールが\n" +
        "    単純キーワード検索を上回る効果を示していない。",
    );
  }
  if (recallLoss > 0) {
    console.log(
      `    一方で Recall が ${recallLoss}ポイント低下している。\n` +
        `    ルールを厳しくした分、拾えなくなったケースがあることを意味する。`,
    );
  }

  console.log("\n" + "-".repeat(74));
  console.log("③ 理想的なLLM全文分析（上限のベンチマーク）");
  console.log("-".repeat(74));
  console.log("  未測定。Azure OpenAI に未接続のため。");
  console.log(
    "  なおLLM全文分析はNiceCatchの代替ではない。NiceCatchはメッセージ単位でしか\n" +
      "  判定しないのに対し、LLMは複数メッセージを横断して読める。両者は別物であり、\n" +
      "  ③は「理論上どこまで拾えるか」の目安としてのみ使う。",
  );

  // --- このデータセットでの評価の限界 ---
  console.log("\n" + "=".repeat(74));
  console.log("この比較の限界");
  console.log("=".repeat(74));
  console.log(
    `  ・データ件数が${trapCases.length}件と少なく、1件の違いが数値を大きく動かす\n` +
      "  ・罠付きデータセットは誤検知の検証を目的に作られており、\n" +
      "    実際のチャットにおける正常系とノイズの比率を再現していない\n" +
      "  ・したがってここでのPrecision/Recallは、実運用の値を予測するものではない\n" +
      "  ・「単純キーワード検索より優れているか」という相対比較にのみ使うこと",
  );
}

main();
