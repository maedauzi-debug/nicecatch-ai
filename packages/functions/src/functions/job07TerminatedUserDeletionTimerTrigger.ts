/**
 * JOB-07：退職者検知・削除 本番Timer Trigger。
 * 対応：基本設計書 4.1節（02:10起動）・JOB-07節
 *
 * 既存の業務ロジック（runJob07TerminatedUserDeletion、
 * packages/functions/src/jobs/job07TerminatedUserDeletion.ts）をそのまま
 * 呼び出すだけの配線層である。
 *
 * 同ファイルの冒頭コメントには「Azure Functions Trigger・本番実行配線は
 * いずれも今回のスコープ外」と記載されていたが、確認により、
 * これは仕様未確定を意味するものではなく、実装当時の作業範囲を業務ロジックの
 * 実装のみに絞るための意図的な先送りであったことを確認済みである
 * （起動時刻・失敗時挙動とも基本設計書4.1節・4.3節に確定値として存在する）。
 * 本Triggerの追加により、この先送りを解消する。
 */
import { app, InvocationContext, Timer } from "@azure/functions";
import { getAzureSqlPool } from "../lib/azureSqlConnection";
import { AzureSqlUserRepository } from "../repositories/userRepository";
import { AzureSqlCandidateRepository } from "../repositories/candidateRepository";
import { runJob07TerminatedUserDeletion } from "../jobs/job07TerminatedUserDeletion";

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job07TerminatedUserDeletionTimer(
  _myTimer: Timer,
  context: InvocationContext,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const userRepository = new AzureSqlUserRepository(getPool);
  const candidateRepository = new AzureSqlCandidateRepository(getPool);

  const result = await runJob07TerminatedUserDeletion(userRepository, candidateRepository, nowIso);

  context.log(
    `[job07TerminatedUserDeletionTimer] deleted=${result.deletedCandidateIds.length} failed=${result.failedItems.length}`,
  );
}

// 基本設計書4.1節の起動時刻（02:10）をJSTでそのまま表現（WEBSITE_TIME_ZONE前提）。
app.timer("job07TerminatedUserDeletionTimer", {
  schedule: "0 10 2 * * *",
  handler: job07TerminatedUserDeletionTimer,
});
