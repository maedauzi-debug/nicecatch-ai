/**
 * 第2.5次PoC Phase 5・6 実行：新規未知ケース50件＋帰属境界30件。
 * 実行：npm run poc:17 --workspace=@nicecatch/functions
 */
import { extractCandidateSeeds } from "../lib/candidateExtraction";
import { calculateConfidence } from "../lib/confidenceCalculator";
import { unknownCases } from "./poc17UnknownCases";
import { boundaryCases } from "./poc18BoundaryCases";

function isDisplayed(confidence: string): boolean {
  return confidence === "high" || confidence === "medium";
}

function runPhase5(): { correct: number; total: number; judged: number } {
  console.log("=".repeat(78));
  console.log("Phase 5：新規未知ケース（50件）");
  console.log("=".repeat(78));

  let correct = 0;
  let judged = 0;
  const wrongCases: string[] = [];

  for (const c of unknownCases) {
    const seeds = extractCandidateSeeds(c.message, "t", "ch", "demo-connection");
    const seed = seeds[0];
    const displayed = seed !== undefined && isDisplayed(calculateConfidence(seed));

    if (c.shouldBeDisplayed === null) {
      console.log(`[${c.id}/${c.type}] 判断保留 実際=${displayed ? "表示" : "非表示"}  ${c.label}`);
      continue;
    }
    judged += 1;
    const ok = displayed === c.shouldBeDisplayed;
    if (ok) correct += 1;
    else
      wrongCases.push(
        `[${c.id}/${c.type}] ${c.label}（期待:${c.shouldBeDisplayed ? "表示" : "非表示"} 実際:${displayed ? "表示" : "非表示"}） ${c.rationale}`,
      );
    console.log(
      `${ok ? "OK  " : "NG！"} [${c.id}/${c.type}] ${c.label} → ${displayed ? "表示" : "非表示"}`,
    );
  }

  console.log(
    `\n判断確定ケース：${correct}/${judged}（判断保留：${unknownCases.length - judged}件）`,
  );
  if (wrongCases.length > 0) {
    console.log("\n【誤りの詳細】");
    for (const w of wrongCases) console.log(`  ${w}`);
  }
  return { correct, total: unknownCases.length, judged };
}

function runPhase6(): { correct: number; total: number; judged: number } {
  console.log("\n" + "=".repeat(78));
  console.log("Phase 6：帰属境界テスト（30件）");
  console.log("=".repeat(78));

  let correct = 0;
  let judged = 0;
  const wrongCases: string[] = [];

  for (const c of boundaryCases) {
    const seeds = extractCandidateSeeds(c.message, "t", "ch", "demo-connection");
    const attributedToPoster = seeds.some((s) => s.actorUserId === "u-poster");

    if (c.shouldAttributeToPoster === null) {
      console.log(
        `[${c.id}] 判断保留 実際=${attributedToPoster ? "投稿者に帰属" : "帰属せず"}  ${c.label}`,
      );
      continue;
    }
    judged += 1;
    const ok = attributedToPoster === c.shouldAttributeToPoster;
    if (ok) correct += 1;
    else
      wrongCases.push(
        `[${c.id}] ${c.label}（期待:${c.shouldAttributeToPoster ? "帰属" : "非帰属"} 実際:${attributedToPoster ? "帰属" : "非帰属"}） ${c.rationale}`,
      );
    console.log(
      `${ok ? "OK  " : "NG！"} [${c.id}] ${c.label} → ${attributedToPoster ? "投稿者に帰属" : "帰属せず"}`,
    );
  }

  console.log(
    `\n判断確定ケース：${correct}/${judged}（判断保留：${boundaryCases.length - judged}件）`,
  );
  if (wrongCases.length > 0) {
    console.log("\n【誤りの詳細（重大：誤帰属の疑い）】");
    for (const w of wrongCases) console.log(`  ${w}`);
  }
  return { correct, total: boundaryCases.length, judged };
}

function main(): void {
  const p5 = runPhase5();
  const p6 = runPhase6();

  console.log("\n" + "=".repeat(78));
  console.log("総合結果");
  console.log("=".repeat(78));
  console.log(`Phase 5：${p5.correct}/${p5.judged}（全${p5.total}件中、判断保留除く）`);
  console.log(`Phase 6：${p6.correct}/${p6.judged}（全${p6.total}件中、判断保留除く）`);

  if (p5.correct < p5.judged || p6.correct < p6.judged) {
    process.exitCode = 1;
  }
}

main();
