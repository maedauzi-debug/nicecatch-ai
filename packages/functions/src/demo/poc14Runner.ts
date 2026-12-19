/**
 * PoC-14 実行スクリプト：仮想企業データに対する実証PoC。
 *
 * 【実行方針】
 * ・NiceCatchの内部処理（candidateExtraction / confidenceCalculator等）は一切変更しない
 * ・Ground Truth（poc14VirtualCompanyData.ts）は本スクリプトの実行結果を見て事後的に
 *   書き換えていない（別ファイルとして先に確定済み）
 * ・AI分析（JOB-03）はAzure OpenAI未接続のためスタブのまま。したがって本スクリプトが
 *   測定できるのは「候補抽出・信頼度算出」の段階までであり、AIによる要約品質は測れない。
 *   これは実装上の制約であり、隠さずそのまま報告する。
 *
 * 実行：npm run poc:14 --workspace=@nicecatch/functions
 */
import { containsKeyword, extractPlainText } from "@nicecatch/shared";
import { extractSeeds } from "../jobs/job02ProcessMessages";
import { createGuestUserChecker } from "../lib/guestFilter";
import { calculateConfidence } from "../lib/confidenceCalculator";
import { dataset, TEAM_ID, CHANNEL_ID, type DataPoint } from "./poc14VirtualCompanyData";

const guestChecker = createGuestUserChecker([]);

interface CaseResult {
  dataId: string;
  importance: string;
  category: string;
  difficulty: string;
  shouldCatch: boolean;
  niceCatchCaught: boolean; // 候補化された
  niceCatchDisplayed: boolean; // 信頼度highで実際に画面に出る
  keywordSearchCaught: boolean;
}

function runNiceCatch(dp: DataPoint): { candidate: boolean; displayed: boolean } {
  const result = extractSeeds({
    connectionId: "demo-connection",
    messages: [dp.message],
    teamId: TEAM_ID,
    channelId: CHANNEL_ID,
    guestChecker,
  });
  const seed = result.seeds[0];
  const candidate = result.seeds.length > 0;
  const displayed = seed !== undefined && calculateConfidence(seed) === "high";
  return { candidate, displayed };
}

function runKeywordSearch(dp: DataPoint): boolean {
  const text = extractPlainText(dp.message);
  const replyTexts = (dp.message.replies ?? []).map((r) => extractPlainText(r));
  return containsKeyword([text, ...replyTexts].join("\n"));
}

function computeMetrics(results: { predicted: boolean; actual: boolean }[]) {
  const tp = results.filter((r) => r.predicted && r.actual).length;
  const fp = results.filter((r) => r.predicted && !r.actual).length;
  const fn = results.filter((r) => !r.predicted && r.actual).length;
  const tn = results.filter((r) => !r.predicted && !r.actual).length;
  const precision = tp + fp > 0 ? Math.round((tp / (tp + fp)) * 100) : 0;
  const recall = tp + fn > 0 ? Math.round((tp / (tp + fn)) * 100) : 0;
  const f1 =
    precision + recall > 0 ? Math.round((2 * precision * recall) / (precision + recall)) : 0;
  return { tp, fp, fn, tn, precision, recall, f1 };
}

function main(): void {
  console.log("=".repeat(78));
  console.log("PoC-14：仮想企業データによる実証PoC");
  console.log("=".repeat(78));
  console.log(`\nデータ件数：${dataset.length}件（Ground Truthは実行前に確定済み）\n`);

  const results: CaseResult[] = dataset.map((dp) => {
    const nc = runNiceCatch(dp);
    return {
      dataId: dp.groundTruth.dataId,
      importance: dp.groundTruth.importance,
      category: dp.groundTruth.category,
      difficulty: dp.groundTruth.difficulty,
      shouldCatch: dp.groundTruth.shouldNiceCatchCatch,
      niceCatchCaught: nc.candidate,
      niceCatchDisplayed: nc.displayed,
      keywordSearchCaught: runKeywordSearch(dp),
    };
  });

  // --- ①単純キーワード検索 vs ②NiceCatch(候補化) vs ②'NiceCatch(高信頼度表示) ---
  const kwMetrics = computeMetrics(
    results.map((r) => ({ predicted: r.keywordSearchCaught, actual: r.shouldCatch })),
  );
  const ncMetrics = computeMetrics(
    results.map((r) => ({ predicted: r.niceCatchCaught, actual: r.shouldCatch })),
  );
  const dispMetrics = computeMetrics(
    results.map((r) => ({ predicted: r.niceCatchDisplayed, actual: r.shouldCatch })),
  );

  console.log("-".repeat(78));
  console.log("定量評価（Ground Truth：NiceCatchの現行設計で拾うべきとされるもの が基準）");
  console.log("-".repeat(78));
  for (const [label, m] of [
    ["①単純キーワード検索", kwMetrics],
    ["②NiceCatch（候補化）", ncMetrics],
    ["②'NiceCatch（高信頼度表示のみ）", dispMetrics],
  ] as const) {
    console.log(`\n【${label}】`);
    console.log(`  TP=${m.tp} FP=${m.fp} FN=${m.fn} TN=${m.tn}`);
    console.log(`  Precision=${m.precision}% Recall=${m.recall}% F1=${m.f1}%`);
  }

  // --- 「重要」とラベルされた情報の、実際の見逃し率（構造的限界を含む正直な数字） ---
  const importantCases = results.filter((r) => r.importance === "重要");
  const importantCaught = importantCases.filter((r) => r.niceCatchDisplayed).length;
  const importantMissRate = Math.round(
    ((importantCases.length - importantCaught) / importantCases.length) * 100,
  );

  console.log("\n" + "-".repeat(78));
  console.log("重要情報の見逃し率（Ground Truthで「重要」とラベルした全件が基準）");
  console.log("-".repeat(78));
  console.log(`  「重要」ラベル：${importantCases.length}件`);
  console.log(`  実際に画面に表示された：${importantCaught}件`);
  console.log(`  見逃し率：${importantMissRate}%`);
  console.log(
    "\n  ※ この見逃しには2種類が混在する：\n" +
      "    (a) NiceCatchの設計上「拾う対象外」と割り切っているもの（氏名のみ言及等。バグではない）\n" +
      "    (b) 設計上は拾えるはずなのに実際には拾えていないもの（バグの疑い）\n" +
      "    次のセクションで区別する。",
  );

  // --- 失敗分析：FN/FPを理由別に分類 ---
  console.log("\n" + "-".repeat(78));
  console.log("失敗分析（②'NiceCatch 高信頼度表示 基準）");
  console.log("-".repeat(78));

  const fnCases = results.filter((r) => r.shouldCatch && !r.niceCatchDisplayed);
  const fpCases = results.filter((r) => !r.shouldCatch && r.niceCatchDisplayed);

  console.log(`\n【False Negative：拾うべきなのに表示されない（${fnCases.length}件）】`);
  for (const r of fnCases) {
    console.log(`  [${r.dataId}] ${r.category}/${r.difficulty} - 候補化=${r.niceCatchCaught}`);
  }

  console.log(`\n【False Positive：拾うべきでないのに表示された（${fpCases.length}件）】`);
  for (const r of fpCases) {
    console.log(`  [${r.dataId}] ${r.category}/${r.difficulty}`);
  }

  // --- 難易度別 ---
  console.log("\n" + "-".repeat(78));
  console.log("難易度別の的中率（②' NiceCatch 高信頼度表示 基準）");
  console.log("-".repeat(78));
  for (const diff of ["Easy", "Medium", "Hard", "Trap"]) {
    const inDiff = results.filter((r) => r.difficulty === diff);
    if (inDiff.length === 0) continue;
    const correct = inDiff.filter((r) => r.niceCatchDisplayed === r.shouldCatch).length;
    console.log(`  ${diff.padEnd(7)} ${correct}/${inDiff.length} 件が期待どおり`);
  }

  // --- 人間確認負担の実測（候補ベース） ---
  const totalCandidates = results.filter((r) => r.niceCatchCaught).length;
  const displayedCandidates = results.filter((r) => r.niceCatchDisplayed).length;
  console.log("\n" + "-".repeat(78));
  console.log("人間確認負担（このデータセットでの実測）");
  console.log("-".repeat(78));
  console.log(`  投入メッセージ数　　　　：${dataset.length}件`);
  console.log(`  候補化された件数　　　　：${totalCandidates}件（DB登録される全件）`);
  console.log(`  本人画面に表示される件数：${displayedCandidates}件（信頼度highのみ）`);
  console.log(
    `  → 30日分を模したこのデータセットでは、本人が確認するのは${dataset.length}件中${displayedCandidates}件`,
  );

  console.log("\n" + "=".repeat(78));
  console.log("PoC-14 完了。詳細な分析・比較Cは別途レポートにまとめる。");
  console.log("=".repeat(78));
}

main();
