#!/usr/bin/env node
/**
 * scripts/run-all-pocs.mjs
 *
 * 【なぜ必要か】この会話全体で、`poc:06`〜`poc:17`を1つずつ個別に実行し、
 * それぞれ `grep "結果：\|総合：\|Precision"` のような形で結果行だけを
 * 抜き出す、という手順を何十回も繰り返してきた。1回あたりはtool呼び出し
 * 1〜2回で済んでも、積み重なると無視できない量になる。
 *
 * このスクリプトは全PoCを1回のプロセスで実行し、各スクリプトの標準出力から
 * 「結果として意味のある行」だけを正規表現で抜き出して1行に要約する。
 * 失敗したPoCのみ、該当ブロックの全文を表示する（成功したものの全文は
 * 表示しない＝ここでトークンを節約する）。
 *
 * 使い方：node scripts/run-all-pocs.mjs
 *         node scripts/run-all-pocs.mjs --verbose   （全出力を表示）
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const verbose = process.argv.includes("--verbose");

const functionsPkg = JSON.parse(
  readFileSync(join(rootDir, "packages/functions/package.json"), "utf-8"),
);
const pocScripts = Object.keys(functionsPkg.scripts)
  .filter((k) => k.startsWith("poc:"))
  .sort();

// 各PoCの出力から「結果」として抜き出したい行のパターン。
// 新しいPoCスクリプトを追加した場合、ここに一致する結果行を出力させれば
// このスクリプトを変更せずに自動で拾われる。
const RESULT_LINE_PATTERN =
  /(結果：|総合：|誤り件数|見逃し率|一致率|Precision|F1\s*[:=：]|判断確定ケース|件\/月|候補化|表示件数|API呼び出し試行|重大な誤帰属|構造化データを出力)/;

function runOne(scriptName) {
  let stdout = "";
  let ok = true;
  try {
    stdout = execSync(`npm run ${scriptName} --workspace=@nicecatch/functions`, {
      cwd: rootDir,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    ok = false;
    stdout = (err.stdout ?? "") + (err.stderr ?? "");
  }
  const resultLines = stdout
    .split("\n")
    .filter((line) => RESULT_LINE_PATTERN.test(line))
    .map((line) => line.trim());
  return { scriptName, ok, resultLines, fullOutput: stdout };
}

console.log(`全${pocScripts.length}件のPoCスクリプトを実行します...\n`);

// shared/functionsの事前ビルド（個別実行時の重複ビルドを避けるため一度だけ行う）
try {
  execSync("npm run build --workspace=@nicecatch/shared", { cwd: rootDir, stdio: "pipe" });
  execSync("npm run build --workspace=@nicecatch/functions", { cwd: rootDir, stdio: "pipe" });
} catch (err) {
  console.error("事前ビルドに失敗しました:");
  console.error((err.stdout ?? "").toString());
  console.error((err.stderr ?? "").toString());
  process.exit(1);
}

const results = pocScripts.map(runOne);

console.log("=".repeat(78));
console.log("PoC実行結果サマリー");
console.log("=".repeat(78));

let anyTrulyFailed = false;
for (const r of results) {
  const mark = r.ok ? "✓" : "△";
  // 【重要】exit code != 0 だからといって即座に全文出力しない。
  // 一部のPoC（罠付きデータセット等）は、既知の限界（皮肉の判定不能等）を
  // 含む結果を意図的にexitCode=1で返す設計になっており、これは
  // 「異常」ではなく「想定内の部分的失敗」であることが多い。
  // 要約行（resultLines）が取得できていれば、それで十分な情報が伝わるため
  // 全文は出力しない。要約行が全く得られない場合のみ、真の異常とみなして
  // 全文を出す（パースに失敗した＝本当に想定外の壊れ方をした可能性が高い）。
  const trulyFailed = !r.ok && r.resultLines.length === 0;
  if (trulyFailed) anyTrulyFailed = true;

  console.log(`${mark} ${r.scriptName}${r.ok ? "" : "（exitCode!=0。要約参照）"}`);
  if (r.resultLines.length > 0) {
    for (const line of r.resultLines) console.log(`    ${line}`);
  } else {
    console.log(`    (結果行が見つかりませんでした。--verboseで全文確認)`);
  }
  if ((verbose || trulyFailed) && r.fullOutput) {
    console.log("    --- 全出力 ---");
    console.log(
      r.fullOutput
        .split("\n")
        .map((l) => `    ${l}`)
        .join("\n"),
    );
  }
}

console.log("=".repeat(78));
console.log(
  anyTrulyFailed
    ? "結果の要約すら取得できないPoCがありました（真の異常の疑い）。"
    : "全PoCの実行が完了し、結果を取得できました（exitCode!=0の項目は要約を確認）。",
);
process.exit(anyTrulyFailed ? 1 : 0);
