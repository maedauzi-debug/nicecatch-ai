/**
 * JOB-05：確認期間経過処理 本番Timer Trigger。
 * 対応：基本設計書 4.1節（01:45起動）・4.2節（JOB-05仕様）
 *
 * 既存の業務ロジック（runJob05ExpireSelfReviewPeriod、
 * packages/functions/src/jobs/job05ExpireSelfReviewPeriod.ts）をそのまま
 * 呼び出すだけの配線層である。ロジック自体（対象抽出条件・個別失敗時の
 * スキップ方針）は一切変更していない。
 *
 * 【独立Timerとした理由】基本設計書4.3節の
 * 「JOB-04〜06：後続を継続」要件を、Timer構成の独立性によって構造的に満たすため、
 * JOB-05もJOB-04・JOB-06とは別のTimer関数として実装する。
 */
import { app, InvocationContext, Timer } from "@azure/functions";
import { getAzureSqlPool } from "../lib/azureSqlConnection";
import { AzureSqlCandidateRepository } from "../repositories/candidateRepository";
import { runJob05ExpireSelfReviewPeriod } from "../jobs/job05ExpireSelfReviewPeriod";

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job05ExpireSelfReviewPeriodTimer(
  _myTimer: Timer,
  context: InvocationContext,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const candidateRepository = new AzureSqlCandidateRepository(getPool);

  const result = await runJob05ExpireSelfReviewPeriod(candidateRepository, nowIso);

  context.log(
    `[job05ExpireSelfReviewPeriodTimer] transitioned=${result.transitionedCandidateIds.length} failed=${result.failedItems.length}`,
  );
}

// 基本設計書4.1節の起動時刻（01:45）をJSTでそのまま表現（WEBSITE_TIME_ZONE前提）。
app.timer("job05ExpireSelfReviewPeriodTimer", {
  schedule: "0 45 1 * * *",
  handler: job05ExpireSelfReviewPeriodTimer,
});
