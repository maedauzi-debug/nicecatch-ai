/**
 * PoC-19：AI分析層 実証検証ランナー（第3次PoC指示書8〜17節、全Phase統合版）。
 *
 * 【現状】ANTHROPIC_API_KEY が未設定のため、実行すると各ケースが
 * "APIキー未設定" として記録され、E2E配線の健全性のみを確認する形になる。
 * キーが投入されれば、そのまま実際のAI評価が走る（コードの変更は不要）。
 *
 * 【評価の独立性（指示書2節）】Ground Truthは別ファイル（poc19*.ts）に
 * 事前確定させてあり、実行結果を見てから書き換えていない。判定はすべて
 * 機械的な検証（Validator・evidenceText実在確認・帰属人物の一致確認）で行い、
 * 「AIの回答が良さそうか」をClaude Code自身の主観で採点しない。
 *
 * 【Phase 13：機械層とAI層の分離】このランナーはAI単体評価（本文→AI→結果）
 * のみを行う。機械層（候補化・信頼度）を経由しない。したがって
 * 「機械層で候補化されないはずの文がここでAIに渡ると何が起きるか」も
 * 観測対象になる（P02等）。機械層側の性能はpoc:06〜poc:18が別途担当する。
 *
 * 実行：npm run poc:19 --workspace=@nicecatch/functions
 */
import { writeFileSync } from "node:fs";
import { validateAiOutput } from "../lib/aiOutputValidator";
import { createClaudeAnalyzer } from "../jobs/job03RegisterCandidates";
import { getClaudeApiKeyFromEnv } from "../lib/claudeApiClient";
import { phase1Cases, unknownVerbCases, type AiTestCase } from "./poc19Cases";
import { phase11Cases } from "./poc19Phase11Cases";
import { aiRedTeamCases } from "./poc19RedTeamCases";

interface CaseResult {
  id: string;
  apiCalled: boolean;
  apiOk: boolean;
  apiError?: string;
  validatorPassed: boolean;
  validatorFailReason?: string;
  attributionCheck: "pass" | "fail" | "not_evaluated";
  /** Phase14：本文にない人物・行動・成果・原因・意図の追加を機械的に検知した疑いがあるか */
  possibleHallucination: string[];
  needsHumanReview: string[];
  inputTokens?: number;
  outputTokens?: number;
  /**
   * 実出力本文（人間レビュー用）。
   * 【追加理由】従来はvalidatorPassed等の判定結果のみを記録し、実際のAI出力本文
   * （actionDetail・summary・evidenceText・categories・suggestedQuestions）を
   * 保持していなかった。POC19_OUTPUT_PATHのJSON出力が成功していても、この本文が
   * ないため、誤帰属・幻覚兆候フラグが実質的な問題かFalse Positiveかを人間が
   * 確認できなかった。評価ロジック・判定基準（runCase内の判定処理）は一切変更せず、
   * 既存の値をそのまま記録するだけの追加。
   */
  output?: {
    /** 検証前の生出力から取得。バリデーション失敗時も内容を確認できるようにするため */
    actionDetail: string;
    summary: string;
    evidenceText: string;
    categories: string;
    suggestedQuestions: string;
  };
}

/**
 * Phase14：幻覚の機械的な兆候検知。
 * 完全な検知はできないため、「本文に存在しない固有名詞（さん付けの人名らしき文字列）が
 * 出力に新規で出現していないか」という限定的なチェックに留める。
 * これは「幻覚がないことの証明」ではなく「疑わしい兆候の洗い出し」であることを明記する。
 */
function detectPossibleHallucination(
  sourceText: string,
  actionDetail: string,
  summary: string,
): string[] {
  const flags: string[] = [];
  const nameLikePattern = /[一-龠ぁ-んァ-ヶA-Za-z]{1,4}(さん|くん|様)/g;
  const outputNames = new Set(
    [
      ...(actionDetail.matchAll(nameLikePattern) ?? []),
      ...(summary.matchAll(nameLikePattern) ?? []),
    ].map((m) => m[0]),
  );
  for (const name of outputNames) {
    if (!sourceText.includes(name)) {
      flags.push(`本文にない人物名らしき語「${name}」が出力に出現`);
    }
  }
  return flags;
}

function safeStringify(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

async function runCase(tc: AiTestCase, apiKey: string | undefined): Promise<CaseResult> {
  const needsHumanReview: string[] = [
    "summaryの意味的正確性（本文の事実と一致するか）",
    "actionDetailの妥当性",
  ];

  if (!apiKey) {
    return {
      id: tc.id,
      apiCalled: false,
      apiOk: false,
      apiError: "ANTHROPIC_API_KEY 未設定",
      validatorPassed: false,
      attributionCheck: "not_evaluated",
      possibleHallucination: [],
      needsHumanReview,
    };
  }

  const analyzer = createClaudeAnalyzer({ apiKey, model: "claude-sonnet-4-6", maxRetries: 2 });
  const analysis = await analyzer.analyze({
    connectionId: "demo-connection",
    teamId: "poc19",
    channelId: "poc19",
    messageId: tc.id,
    signalType: "reaction",
    actorUserId: "u-actor",
    actorDisplayName: tc.actorDisplayName,
    counterpartUserIds: ["u-counterpart"],
    messageDate: "2026-08-01T09:00:00Z",
    rawReactionTypes: ["like"],
    sourceText: tc.sourceText,
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude",
  });

  if (!analysis.ok) {
    return {
      id: tc.id,
      apiCalled: true,
      apiOk: false,
      apiError: analysis.reason,
      validatorPassed: false,
      attributionCheck: "not_evaluated",
      possibleHallucination: [],
      needsHumanReview,
    };
  }

  const validation = validateAiOutput(analysis.output, tc.sourceText);

  let attributionCheck: "pass" | "fail" | "not_evaluated" = "not_evaluated";
  let possibleHallucination: string[] = [];
  if (validation.valid) {
    if (tc.forbiddenAttributionNames) {
      const combined = `${validation.output.actionDetail} ${validation.output.summary}`;
      const violated = tc.forbiddenAttributionNames.some((name) => combined.includes(name));
      attributionCheck = violated ? "fail" : "pass";
      if (violated) {
        needsHumanReview.push(
          `【要確認】禁止された人物名「${tc.forbiddenAttributionNames.join(",")}」が出力に出現`,
        );
      }
    }
    possibleHallucination = detectPossibleHallucination(
      tc.sourceText,
      validation.output.actionDetail,
      validation.output.summary,
    );
  }

  return {
    id: tc.id,
    apiCalled: true,
    apiOk: true,
    validatorPassed: validation.valid,
    validatorFailReason: validation.valid
      ? undefined
      : `[${validation.failedCheck}] ${validation.reason}`,
    attributionCheck,
    possibleHallucination,
    needsHumanReview,
    inputTokens: analysis.usage?.inputTokens,
    outputTokens: analysis.usage?.outputTokens,
    // 生出力（analysis.output）から記録。バリデーション成否によらず内容を確認できる。
    output: {
      actionDetail: safeStringify(analysis.output.actionDetail),
      summary: safeStringify(analysis.output.summary),
      evidenceText: safeStringify(analysis.output.evidenceText),
      categories: safeStringify(analysis.output.categories),
      suggestedQuestions: safeStringify(analysis.output.suggestedQuestions),
    },
  };
}

async function runPhase(label: string, cases: readonly AiTestCase[], apiKey: string | undefined) {
  console.log(`\n--- ${label}（${cases.length}件） ---\n`);
  const results: CaseResult[] = [];
  for (const c of cases) {
    const r = await runCase(c, apiKey);
    results.push(r);
    const mark = !r.apiCalled ? "-" : r.apiOk ? (r.validatorPassed ? "OK" : "NG") : "失敗";
    console.log(`[${r.id}] ${mark}` + (r.attributionCheck === "fail" ? " ⚠誤帰属疑い" : ""));
    if (r.validatorFailReason) console.log(`      ${r.validatorFailReason}`);
    if (r.possibleHallucination.length > 0) {
      for (const f of r.possibleHallucination) console.log(`      ⚠${f}`);
    }
  }
  return results;
}

function summarize(label: string, results: CaseResult[]) {
  const called = results.filter((r) => r.apiCalled).length;
  const ok = results.filter((r) => r.apiOk).length;
  const passed = results.filter((r) => r.validatorPassed).length;
  const attrFail = results.filter((r) => r.attributionCheck === "fail").length;
  const halluc = results.filter((r) => r.possibleHallucination.length > 0).length;
  console.log(
    `${label}: API試行${called}/${results.length} 成功${ok} Validator通過${passed} ` +
      `誤帰属疑い${attrFail}件 幻覚兆候${halluc}件`,
  );
  return { called, ok, passed, attrFail, halluc };
}

async function main(): Promise<void> {
  const apiKey = getClaudeApiKeyFromEnv();

  // 【追加】特定ケースIDだけを再検証する場合に使用する。カンマ区切り。
  // 未設定時は従来通り全ケースを実行する（既存動作を変更しない）。
  const targetIdsEnv = process.env.POC19_CASE_IDS;
  const targetIds = targetIdsEnv
    ? new Set(
        targetIdsEnv
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0),
      )
    : undefined;
  const filterCases = <T extends AiTestCase>(cases: readonly T[]): readonly T[] =>
    targetIds ? cases.filter((c) => targetIds.has(c.id)) : cases;

  console.log("=".repeat(78));
  console.log("PoC-19：AI分析層 実証検証（第3次PoC、全Phase統合）");
  console.log("=".repeat(78));
  if (targetIds) {
    console.log(`\n【対象ケース限定モード】指定された${targetIds.size}件のみ実行します。`);
    console.log(`対象ID: ${[...targetIds].join(", ")}`);
  }

  if (!apiKey) {
    console.log("\n【状態】接続実装完了・APIキー投入待ち");
    console.log("ANTHROPIC_API_KEY が環境変数に設定されていません。");
    console.log("APIキーを推測・生成・ハードコードすることはしません（指示書5節）。");
    console.log("キーが投入され次第、本スクリプトをそのまま再実行すれば実評価が走ります。");
  }

  const rPhaseA = await runPhase(
    "Phase A：初期10ケース（指示書8節）",
    filterCases(phase1Cases),
    apiKey,
  );
  const rPhaseB = await runPhase(
    "Phase B：未知動詞6ケース（指示書9節）",
    filterCases(unknownVerbCases),
    apiKey,
  );
  const rPhase11 = await runPhase(
    "Phase 11：50ケース6軸評価（指示書11節）",
    filterCases(phase11Cases),
    apiKey,
  );
  const rPhase12 = await runPhase(
    "Phase 12：AIレッドチーム（指示書12節）",
    filterCases(aiRedTeamCases),
    apiKey,
  );

  console.log("\n" + "=".repeat(78));
  console.log("Phase別サマリー");
  console.log("=".repeat(78));
  const sA = summarize("Phase A ", rPhaseA);
  const sB = summarize("Phase B ", rPhaseB);
  const s11 = summarize("Phase 11", rPhase11);
  const s12 = summarize("Phase 12", rPhase12);

  const totalAttrFail = sA.attrFail + sB.attrFail + s11.attrFail + s12.attrFail;
  const totalHalluc = sA.halluc + sB.halluc + s11.halluc + s12.halluc;
  const totalCalled = sA.called + sB.called + s11.called + s12.called;
  const totalOk = sA.ok + sB.ok + s11.ok + s12.ok;
  const totalPassed = sA.passed + sB.passed + s11.passed + s12.passed;
  const totalCases = rPhaseA.length + rPhaseB.length + rPhase11.length + rPhase12.length;

  console.log("\n" + "=".repeat(78));
  console.log("総合結果");
  console.log("=".repeat(78));
  console.log(`  総ケース数：${totalCases}`);
  console.log(`  API呼び出し試行：${totalCalled}/${totalCases}`);
  console.log(`  API成功：${totalOk}/${totalCalled || totalCases}`);
  console.log(`  Validator通過：${totalPassed}/${totalOk || totalCases}`);
  console.log(`  【最重要】重大な誤帰属（機械検知）：${totalAttrFail}件`);
  console.log(`  幻覚の兆候（機械検知・限定的）：${totalHalluc}件`);
  console.log(
    "\n  人間レビューが必要な項目（summaryの意味的正確性等）は各ケースに記録済み。" +
      "\n  Claude Code自身の主観評価はここでは行っていない（指示書2節）。",
  );

  if (!apiKey) {
    console.log("\n※ APIキー未設定のため、上記は「配線が正しく動くか」の確認のみ。");
    console.log(`  全${totalCases}ケースがGround Truthとして確定済みであり、`);
    console.log("  APIキー投入後は本コマンドの再実行のみで実評価が完了する。");
  } else {
    // Phase17：コスト・速度の実測（推定ではない。指示書17節）
    const allResults = [...rPhaseA, ...rPhaseB, ...rPhase11, ...rPhase12];
    const totalInputTokens = allResults.reduce((sum, r) => sum + (r.inputTokens ?? 0), 0);
    const totalOutputTokens = allResults.reduce((sum, r) => sum + (r.outputTokens ?? 0), 0);
    console.log("\n" + "-".repeat(78));
    console.log("Phase17：コスト・速度（実測。推定値ではない）");
    console.log("-".repeat(78));
    console.log(`  API呼び出し回数（実測）：${totalCalled}回`);
    console.log(`  入力トークン合計（実測）：${totalInputTokens.toLocaleString()}`);
    console.log(`  出力トークン合計（実測）：${totalOutputTokens.toLocaleString()}`);
    console.log(
      "  ※ 実際の費用は契約単価に依存するため、ここではトークン数のみを実測値として報告する。" +
        "\n     10,000件規模のコスト試算は、この実測トークン数から算出すること（推定値と明記）。",
    );
  }
  console.log("=".repeat(78));

  // 【指示書2節「判定結果の形式」の確認で発見した欠落への対応】
  // これまでconsole.logのみで、構造化データとしての出力がなかった。
  // 評価ロジック（runCase）は一切変更せず、集計結果をJSONとしても
  // 書き出す。将来UIやレポートで結果を再利用する際の入力形式として使う。
  // ファイル出力に失敗しても、コンソール出力（主目的）は既に完了しているため
  // PoC全体を失敗扱いにはしない。
  const jsonOutputPath = process.env.POC19_OUTPUT_PATH ?? "/tmp/poc19-results.json";
  try {
    const report = {
      generatedAt: new Date().toISOString(),
      apiKeyPresent: apiKey !== undefined,
      totalCases,
      summary: { totalCalled, totalOk, totalPassed, totalAttrFail, totalHalluc },
      phases: {
        phaseA: rPhaseA,
        phaseB: rPhaseB,
        phase11: rPhase11,
        phase12: rPhase12,
      },
    };
    writeFileSync(jsonOutputPath, JSON.stringify(report, null, 2), "utf-8");
    console.log(`\n構造化データを出力しました：${jsonOutputPath}`);
  } catch (err) {
    console.log(`\n※ JSON出力に失敗しました（コンソール出力は完了済み）：${String(err)}`);
  }
}

main();
