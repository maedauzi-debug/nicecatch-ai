/**
 * PoC-16 再検証：無言リアクション対応を本番コードへ統合した後の確認。
 *
 * 【背景】当初はconfidenceCalculator.tsとは独立した実験実装（poc16OptionBConfidence.ts）で
 * A/Bを比較していたが、その実験実装は独自の簡易な完了表現リストを使っており、
 * isNonContributionMessageが既に持つ安全機構（「了解しました」等の受諾の返事の除外）を
 * 再利用していなかったため、50件中5件の誤検知（了解しました等）が発生していた。
 *
 * バグ修正として、実験実装を使うのをやめ、isNonContributionMessageを正しく再利用する形で
 * 本番のconfidenceCalculator.tsへ直接統合した。本スクリプトは、統合後の本番コードで
 * 同じ50件データセットを再実行し、5件の誤検知が解消されたことを確認する。
 *
 * 実行：npm run poc:16-verify --workspace=@nicecatch/functions
 */
import { extractCandidateSeeds } from "../lib/candidateExtraction";
import { calculateConfidence } from "../lib/confidenceCalculator";
import { abCases } from "./poc16ABCases";

function isDisplayed(confidence: string): boolean {
  return confidence === "high" || confidence === "medium";
}

function main(): void {
  console.log("=".repeat(78));
  console.log("PoC-16 再検証：本番コード（統合後）での50ケース再実行");
  console.log("=".repeat(78));

  const positives = abCases.filter(
    (c) => c.group === "拾うべき" || (c.group === "曖昧" && c.shouldBeCaughtByB),
  );
  const negatives = abCases.filter(
    (c) => c.group === "拾ってはいけない" || (c.group === "曖昧" && !c.shouldBeCaughtByB),
  );

  function confOf(caseId: string): string {
    const c = abCases.find((x) => x.id === caseId)!;
    const seeds = extractCandidateSeeds(c.message, "t", "ch", "demo-connection");
    const seed = seeds[0];
    return seed ? calculateConfidence(seed) : "候補化なし";
  }

  const tp = positives.filter((c) => isDisplayed(confOf(c.id))).length;
  const fn = positives.length - tp;
  const fp = negatives.filter((c) => isDisplayed(confOf(c.id))).length;
  const tn = negatives.length - fp;

  const precision = tp + fp > 0 ? Math.round((tp / (tp + fp)) * 100) : 0;
  const recall = tp + fn > 0 ? Math.round((tp / (tp + fn)) * 100) : 0;
  const f1 =
    precision + recall > 0 ? Math.round((2 * precision * recall) / (precision + recall)) : 0;

  console.log(`\nTP=${tp} FP=${fp} FN=${fn} TN=${tn}`);
  console.log(`Precision=${precision}% Recall=${recall}% F1=${f1}%`);

  console.log("\n" + "-".repeat(78));
  console.log(
    "誤検知の詳細（修正前は5件：了解しました／作業完了のみ／承知の返事／確認のみ／未来の予告）",
  );
  console.log("-".repeat(78));
  const fpCases = negatives.filter((c) => isDisplayed(confOf(c.id)));
  if (fpCases.length === 0) {
    console.log("  なし（修正確認：5件すべて解消）");
  } else {
    for (const c of fpCases) console.log(`  [${c.id}] ${c.label} → ${confOf(c.id)}`);
  }

  console.log("\n" + "-".repeat(78));
  console.log("取りこぼしの詳細");
  console.log("-".repeat(78));
  const fnCases = positives.filter((c) => !isDisplayed(confOf(c.id)));
  if (fnCases.length === 0) {
    console.log("  なし");
  } else {
    for (const c of fnCases) console.log(`  [${c.id}] ${c.label} → ${confOf(c.id)}`);
  }

  console.log("\n" + "=".repeat(78));
  if (fp > 0) {
    console.log(`結果：誤検知が${fp}件残存。追加調査が必要。`);
    process.exitCode = 1;
  } else {
    console.log("結果：誤検知0件。修正確認完了。");
  }
  console.log("=".repeat(78));
}

main();
