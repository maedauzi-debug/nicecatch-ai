/**
 * JOB-01：メッセージ取得 Bテナント用Timer Trigger。
 *
 * 【位置づけ】job01DailyTimerTrigger.ts（Aテナント用）の複製である。処理の流れ
 * （JOB-00の成功確認→SKIP判定、ゲストユーザー取得、runJob01の呼び出し、
 * エラー処理方針）は既存Triggerと同じ。違いは次の点のみ：
 *   1. Connection ID：CONNECTION_ID_B（defaultConnection.ts。値は仮）。
 *      JOB-00の成功確認（T_BATCH_LOG）と、runJob01へ渡すconnectionIdの両方に使う。
 *   2. Function名・handler名（job01DailyTimerB）
 *   3. Graph認証の環境変数（下記）
 *
 * 【Graph認証】Bテナント専用の環境変数（AZURE_TENANT_ID_JOB01B / AZURE_CLIENT_ID_JOB01B /
 * AZURE_CLIENT_SECRET_JOB01B）を使う。Aテナント用のjob01DailyTimerが読む
 * AZURE_*_JOB01（Bサフィックスなし）とは別の変数のため、A/Bの認証情報は独立している。
 *
 * 【Timer schedule】既存と同じ。実行タイミングは後で調整する前提。
 */
import { app, InvocationContext, Timer } from "@azure/functions";
import { getGraphClient } from "@nicecatch/shared";
import { runJob01 } from "../jobs/job01FetchMessages";
import { AzureSqlCandidateRepository } from "../repositories/candidateRepository";
import { AzureSqlTargetChannelRepository } from "../repositories/targetChannelRepository";
import { AzureSqlChannelFetchStatusRepository } from "../repositories/channelFetchStatusRepository";
import { AzureSqlUserRepository } from "../repositories/userRepository";
import { AzureSqlBatchLogRepository } from "../repositories/batchLogRepository";
import { createGuestUserChecker } from "../lib/guestFilter";
import { getAzureSqlPool } from "../lib/azureSqlConnection";
import { getJstCalendarDayUtcRange } from "../lib/dateUtil";
import { CONNECTION_ID_B } from "../lib/defaultConnection";

const SELF_REVIEW_PERIOD_DAYS = 3; // 既存Triggerと同じ確定値
const UPSTREAM_JOB_NAME = "JOB-00";

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job01DailyTimerB(_myTimer: Timer, context: InvocationContext): Promise<void> {
  const startedAt = Date.now();
  context.log(`[DIAG][JOB-01B][ENTRY][invocationId=${context.invocationId}]`);

  const tenantId = process.env.AZURE_TENANT_ID_JOB01B;
  const clientId = process.env.AZURE_CLIENT_ID_JOB01B;
  const clientSecret = process.env.AZURE_CLIENT_SECRET_JOB01B;

  if (!tenantId || !clientId || !clientSecret) {
    context.log(`[DIAG][JOB-01B][ERROR][invocationId=${context.invocationId}] 環境変数不足`);
    throw new Error(
      "Graph認証に必要な環境変数が不足しています（AZURE_TENANT_ID_JOB01B / AZURE_CLIENT_ID_JOB01B / AZURE_CLIENT_SECRET_JOB01B）。",
    );
  }

  // JOB-00依存制御：Bの最新のJOB-00がsuccessの場合のみ実行し、それ以外はSKIPする。
  const batchLogRepository = new AzureSqlBatchLogRepository(getPool);
  const dateRange = getJstCalendarDayUtcRange(new Date().toISOString());
  const upstreamStatus = await batchLogRepository.findLatestJobRunForBusinessDate(
    UPSTREAM_JOB_NAME,
    dateRange.utcStart,
    dateRange.utcEnd,
    CONNECTION_ID_B,
  );

  if (upstreamStatus !== "success") {
    context.log(
      `[DIAG][JOB-01B][SKIP][invocationId=${context.invocationId}] JOB-00 latest status is not success: ${upstreamStatus ?? "no record"}`,
    );
    return;
  }

  const client = getGraphClient({ tenantId, clientId, clientSecret });
  const candidateRepository = new AzureSqlCandidateRepository(getPool);
  const targetChannelRepository = new AzureSqlTargetChannelRepository(getPool);
  const channelFetchStatusRepository = new AzureSqlChannelFetchStatusRepository(getPool);
  const userRepository = new AzureSqlUserRepository(getPool);
  const guestUserIds = await userRepository.findGuestUserIds();
  const guestChecker = createGuestUserChecker(guestUserIds);

  context.log(`[DIAG][JOB-01B][START][invocationId=${context.invocationId}]`);

  let result;
  try {
    result = await runJob01({
      connectionId: CONNECTION_ID_B,
      client,
      targetChannelRepository,
      channelFetchStatusRepository,
      repository: candidateRepository,
      selfReviewPeriodDays: SELF_REVIEW_PERIOD_DAYS,
      guestChecker,
      executedAtIso: new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    context.log(
      `[DIAG][JOB-01B][ERROR][invocationId=${context.invocationId}] durationMs=${Date.now() - startedAt} message=${message}`,
    );
    throw error;
  }

  context.log(
    `[DIAG][JOB-01B][SUCCESS][invocationId=${context.invocationId}] durationMs=${Date.now() - startedAt}`,
  );
  context.log(`[job01DailyTimerB] 完了: channelsProcessed=${result.channelsProcessed}`);
}

// cronは既存のjob01DailyTimerと同じ（WEBSITE_TIME_ZONE前提でJSTの01:00）。
app.timer("job01DailyTimerB", {
  schedule: "0 0 1 * * *",
  handler: job01DailyTimerB,
});
