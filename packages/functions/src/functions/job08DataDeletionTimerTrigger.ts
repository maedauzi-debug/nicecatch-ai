/**
 * JOB-08：データ削除 本番Timer Trigger。
 * 対応：基本設計書 4.1節（02:20起動）・JOB-08節
 *
 * 既存の業務ロジック（runJob08DataDeletion、
 * packages/functions/src/jobs/job08DataDeletion.ts）をそのまま呼び出すだけの
 * 配線層である。経路①（90日超過）・経路③（退職者30日経過）のみを対象とし、
 * 経路②（FR-604本人削除申請）は既存実装通り対象外のまま。
 */
import { app, InvocationContext, Timer } from "@azure/functions";
import { getAzureSqlPool } from "../lib/azureSqlConnection";
import { AzureSqlCandidateRepository } from "../repositories/candidateRepository";
import { runJob08DataDeletion } from "../jobs/job08DataDeletion";

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job08DataDeletionTimer(
  _myTimer: Timer,
  context: InvocationContext,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const candidateRepository = new AzureSqlCandidateRepository(getPool);

  const result = await runJob08DataDeletion(candidateRepository, nowIso);

  context.log(
    `[job08DataDeletionTimer] deleted=${result.deletedCandidateIds.length} failed=${result.failedItems.length}`,
  );
}

// 基本設計書4.1節の起動時刻（02:20）をJSTでそのまま表現（WEBSITE_TIME_ZONE前提）。
app.timer("job08DataDeletionTimer", {
  schedule: "0 20 2 * * *",
  handler: job08DataDeletionTimer,
});
