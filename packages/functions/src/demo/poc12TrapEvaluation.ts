/**
 * PoC-12：罠付きデータセットによる耐性検証。
 *
 * 【独立評価の担保】構想では「データ生成AIと評価AIを分ける」としていた。
 * ここでは、正解ラベルを要件定義書の記述に紐づけて事前に固定し（trapDataset.ts）、
 * 判定はシステムの実装（extractSeeds / calculateConfidence）に行わせる。
 * 採点する側が判定を変えられない構造にすることで、お手盛りの評価を防ぐ。
 *
 * 【この検証の限界】罠の種類は作成者が想像できた範囲に限られる。
 * 実際のチャットには想定外の紛らわしいパターンが必ず存在するため、
 * 全問正解でも「実運用で誤検知しない」ことは意味しない。
 * フェーズ4の試験導入で実データによる確認が必要。
 *
 * 実行：npm run poc:12 --workspace=@nicecatch/functions
 */
import { extractSeeds } from "../jobs/job02ProcessMessages";
import { createGuestUserChecker } from "../lib/guestFilter";
import { calculateConfidence } from "../lib/confidenceCalculator";
import { allCases as trapCases } from "./trapDataset";

const TEAM_ID = "poc-team";
const CHANNEL_ID = "poc-channel";
const guestChecker = createGuestUserChecker([]);

interface Result {
  id: string;
  category: string;
  difficulty: string;
  label: string;
  expected: boolean;
  actual: boolean;
  confidence?: string;
  passed: boolean;
  /** 実装当初から「現状の判定方式では対応できない」と想定していたケースか */
  knownLimitation: boolean;
  rationale: string;
}

function main(): void {
  console.log("=".repeat(74));
  console.log("PoC-12：罠付きデータセットによる誤検知耐性の検証");
  console.log("=".repeat(74));
  console.log(
    "\n正解ラベルは要件定義書の記述に紐づけて事前に固定し、判定はシステム実装に行わせる。\n",
  );

  const results: Result[] = [];

  for (const tc of trapCases) {
    const extraction = extractSeeds({
      connectionId: "demo-connection",
      messages: [tc.message],
      teamId: TEAM_ID,
      channelId: CHANNEL_ID,
      guestChecker,
    });
    const seed = extraction.seeds[0];
    const actualCandidate = extraction.seeds.length > 0;
    const confidence = seed ? calculateConfidence(seed) : undefined;
    const actualDisplayed = confidence === "high";

    // 候補化の可否は全ケースで検証する。
    // high表示の可否は、そのケースが明示的に shouldBeDisplayed を指定している場合のみ
    // 検証する（「候補化はされてよいが表示はされるべきでない」という主張をしている
    // ケースに限定するため）。それ以外のケースは、そもそも表示閾値を検証する目的で
    // 作られていないため、未検証のまま比較すると意図しない失敗を生む。
    const candidacyOk = actualCandidate === tc.shouldBeCandidate;
    const displayOk =
      tc.shouldBeDisplayed === undefined || actualDisplayed === tc.shouldBeDisplayed;

    results.push({
      id: tc.id,
      category: tc.category,
      difficulty: tc.difficulty,
      label: tc.label,
      expected: tc.shouldBeCandidate,
      actual: actualCandidate,
      confidence,
      passed: candidacyOk && displayOk,
      knownLimitation: tc.knownLimitation ?? false,
      rationale: tc.rationale,
    });
  }

  // --- 個別結果 ---
  for (const r of results) {
    const mark = r.passed ? "OK  " : "NG！";
    const state = r.actual ? `候補化（信頼度 ${r.confidence}）` : "候補化なし";
    console.log(`${mark} [${r.id}] ${r.label}`);
    console.log(`      ${state}`);
    if (!r.passed) {
      console.log(`      期待：${r.expected ? "候補化される" : "候補化されない"}`);
      console.log(`      根拠：${r.rationale}`);
    }
  }

  // --- 分類別の集計 ---
  console.log("\n" + "-".repeat(74));
  console.log("分類別の結果");
  console.log("-".repeat(74));

  const categories = [...new Set(trapCases.map((t) => t.category))];
  for (const cat of categories) {
    const inCat = results.filter((r) => r.category === cat);
    const passed = inCat.filter((r) => r.passed).length;
    console.log(`  ${cat.padEnd(6)} ${passed}/${inCat.length} 件が期待どおり`);
  }

  // --- 難易度別の集計（監査項目D） ---
  console.log("\n" + "-".repeat(74));
  console.log("難易度別の結果");
  console.log("-".repeat(74));

  const difficulties = ["Easy", "Medium", "Hard", "Trap"];
  for (const diff of difficulties) {
    const inDiff = results.filter((r) => r.difficulty === diff);
    if (inDiff.length === 0) continue;
    const passed = inDiff.filter((r) => r.passed).length;
    const known = inDiff.filter((r) => !r.passed && r.knownLimitation).length;
    const unexpected = inDiff.filter((r) => !r.passed && !r.knownLimitation).length;
    console.log(
      `  ${diff.padEnd(7)} ${passed}/${inDiff.length} 件が期待どおり` +
        (known > 0 ? `（既知の限界：${known}件）` : "") +
        (unexpected > 0 ? `（未想定の失敗：${unexpected}件）` : ""),
    );
  }

  // --- 既知の限界の一覧（監査項目H：レッドチームで想定通り失敗した項目） ---
  const limitationCases = results.filter((r) => r.knownLimitation);
  if (limitationCases.length > 0) {
    console.log("\n" + "-".repeat(74));
    console.log("既知の限界（キーワードベースの判定方式では原理的に対応できない）");
    console.log("-".repeat(74));
    for (const r of limitationCases) {
      const mark = r.passed ? "対応できていた（想定より良い）" : "想定どおり対応できない";
      console.log(`  [${r.id}] ${r.label} → ${mark}`);
    }
  }

  // --- 未想定の失敗（最も重要：知らなかった弱点） ---
  const unexpectedFailures = results.filter((r) => !r.passed && !r.knownLimitation);
  if (unexpectedFailures.length > 0) {
    console.log("\n" + "-".repeat(74));
    console.log("【最重要】未想定の失敗（既知の限界として記録されていなかった不具合）");
    console.log("-".repeat(74));
    for (const r of unexpectedFailures) {
      console.log(`  [${r.id}] ${r.label}`);
      console.log(`      根拠：${r.rationale}`);
    }
  }

  // --- 誤検知の内訳（実運用への影響が最も大きい） ---
  const falsePositives = results.filter((r) => !r.expected && r.actual);
  const falseNegatives = results.filter((r) => r.expected && !r.actual);

  console.log("\n" + "-".repeat(74));
  console.log("実運用への影響");
  console.log("-".repeat(74));
  console.log(`  誤検知（拾ってはいけないものを拾った）：${falsePositives.length}件`);
  console.log(`  取りこぼし（拾うべきものを逃した）　　：${falseNegatives.length}件`);

  if (falsePositives.length > 0) {
    console.log("\n  【誤検知の詳細】誤った実績が本人に提示されるため、優先度が高い");
    for (const f of falsePositives) console.log(`    ・[${f.id}] ${f.label}`);
  }
  if (falseNegatives.length > 0) {
    console.log("\n  【取りこぼしの詳細】");
    for (const f of falseNegatives) console.log(`    ・[${f.id}] ${f.label}`);
  }

  // --- 信頼度による実効的なノイズ抑制の確認 ---
  // 初期運用では信頼度highのみを表示するため（要件定義書9.2節）、
  // 候補化されてもlowに留まれば実質的に表示されない。
  console.log("\n" + "-".repeat(74));
  console.log("初期運用（信頼度highのみ表示）での見え方");
  console.log("-".repeat(74));

  const displayed = results.filter((r) => r.actual && r.confidence === "high");
  const displayedNoise = displayed.filter(
    (r) => trapCases.find((t) => t.id === r.id)?.category === "ノイズ",
  );
  const genuineTotal = trapCases.filter((t) => t.category === "正常").length;
  const displayedGenuine = displayed.filter(
    (r) => trapCases.find((t) => t.id === r.id)?.category === "正常",
  ).length;

  console.log(`  画面に表示される候補：${displayed.length}件`);
  console.log(`    うち本物の貢献　　：${displayedGenuine}/${genuineTotal}件`);
  console.log(`    うちノイズ　　　　：${displayedNoise.length}件`);

  const precision =
    displayed.length > 0 ? Math.round((displayedGenuine / displayed.length) * 100) : 0;
  console.log(`  表示された候補の的中率：${precision}%`);

  // --- 総合判定 ---
  const passedCount = results.filter((r) => r.passed).length;
  console.log("\n" + "=".repeat(74));
  console.log(`総合：${passedCount}/${results.length} 件が期待どおり`);
  console.log("=".repeat(74));

  if (falsePositives.length > 0) {
    console.log(
      "\n【要対応】誤検知がある。誤った実績が本人に提示されると、" +
        "「これは自分の成果ではない」という不信につながり、ツールの信頼性を損なう。",
    );
    process.exitCode = 1;
  } else if (passedCount < results.length) {
    console.log("\n【要検討】取りこぼしがある。要件上の割り切りとして許容できるか確認すること。");
  } else {
    console.log("\n罠をすべて回避している。");
    console.log(
      "\nただし罠の種類は作成者が想像できた範囲に限られる。実際のチャットには" +
        "想定外の紛らわしいパターンが必ず存在するため、\nこの結果は" +
        "「実運用で誤検知しない」ことを意味しない。フェーズ4での実データ確認が必要。",
    );
  }
}

main();
