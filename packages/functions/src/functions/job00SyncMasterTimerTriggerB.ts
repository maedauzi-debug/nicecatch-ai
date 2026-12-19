/**
 * JOB-00：マスタ同期 Bテナント用Timer Trigger。
 *
 * 【位置づけ】job00SyncMasterTimerTrigger.ts（Aテナント用）の複製である。
 * 違いは次の3点のみで、処理の流れ（T_BATCH_LOGへのRUNNING→SUCCESS/FAILED記録、
 * runJob00の呼び出し、エラー処理方針）は既存Triggerと同じ。
 *   1. Graph認証の環境変数：AZURE_TENANT_ID_JOB00B / AZURE_CLIENT_ID_JOB00B /
 *      AZURE_CLIENT_SECRET_JOB00B
 *   2. Connection ID：CONNECTION_ID_B（defaultConnection.ts。値は仮）
 *   3. Function名・handler名（job00SyncMasterTimerB）
 *
 * 【job_nameについて】T_BATCH_LOG.job_nameは既存と同じ"JOB-00"のままとする。
 * JOB-00の実行状態を参照するbatchLogRepository.findLatestJobRunForBusinessDateは
 * job_nameとconnection_idの両方で絞り込むため、A・Bの記録はconnection_idで区別される。
 *
 * 【Timer schedule】既存と同じ。実行タイミングは後で調整する前提。
 *
 * 【注意】Aテナント用のjob00SyncMasterTimerと同じ時刻に起動する。
 * syncEntraRelationsは、SELECT・UPDATEもconnection_idで絞り込むよう修正した
 * （以前はA・Bの同期が互いの組織関係を終了させうる状態だった）。
 */
import { app, InvocationContext, Timer } from "@azure/functions";
import { getGraphClient } from "@nicecatch/shared";
import { getAzureSqlPool } from "../lib/azureSqlConnection";
import { AzureSqlUserRepository } from "../repositories/userRepository";
import { AzureSqlOrgRelationRepository } from "../repositories/orgRelationRepository";
import { AzureSqlBatchLogRepository } from "../repositories/batchLogRepository";
import { runJob00 } from "../jobs/job00SyncMaster";
import { CONNECTION_ID_B } from "../lib/defaultConnection";

const JOB_NAME = "JOB-00";

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job00SyncMasterTimerB(
  _myTimer: Timer,
  context: InvocationContext,
): Promise<void> {
  const startedAt = Date.now();
  context.log(`[DIAG][JOB-00B][ENTRY][invocationId=${context.invocationId}]`);

  const tenantId = process.env.AZURE_TENANT_ID_JOB00B;
  const clientId = process.env.AZURE_CLIENT_ID_JOB00B;
  const clientSecret = process.env.AZURE_CLIENT_SECRET_JOB00B;

  if (!tenantId || !clientId || !clientSecret) {
    context.log(`[DIAG][JOB-00B][ERROR][invocationId=${context.invocationId}] 環境変数不足`);
    throw new Error(
      "Graph認証に必要な環境変数が不足しています（AZURE_TENANT_ID_JOB00B / AZURE_CLIENT_ID_JOB00B / AZURE_CLIENT_SECRET_JOB00B）。",
    );
  }

  const client = getGraphClient({ tenantId, clientId, clientSecret });
  const userRepository = new AzureSqlUserRepository(getPool);
  const orgRelationRepository = new AzureSqlOrgRelationRepository(getPool);
  const batchLogRepository = new AzureSqlBatchLogRepository(getPool);

  const syncedAtIso = new Date().toISOString();

  // T_BATCH_LOGへRUNNINGを記録できない場合、マスタ更新を開始しない
  // （既存Triggerと同じ方針：状態を記録できない状態でM_USER/M_ORG_RELATIONの
  // 更新を始めると、JOB-01依存制御の前提が崩れるため）。
  const logId = await batchLogRepository.startJobRun(JOB_NAME, syncedAtIso, CONNECTION_ID_B);

  context.log(`[DIAG][JOB-00B][START][invocationId=${context.invocationId}]`);

  let result;
  try {
    result = await runJob00({
      connectionId: CONNECTION_ID_B,
      client,
      userRepository,
      orgRelationRepository,
      syncedAtIso,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    context.log(
      `[DIAG][JOB-00B][ERROR][invocationId=${context.invocationId}] durationMs=${Date.now() - startedAt} message=${message}`,
    );
    // FAILED UPDATE自体が失敗しても、元のrunJob00例外を握りつぶさない（既存Triggerと同じ）。
    try {
      await batchLogRepository.finishJobRunFailed(logId, new Date().toISOString(), message);
    } catch (updateError) {
      const updateMessage = updateError instanceof Error ? updateError.message : "unknown error";
      context.log(
        `[DIAG][JOB-00B][ERROR][invocationId=${context.invocationId}] T_BATCH_LOG FAILED更新にも失敗: ${updateMessage}`,
      );
    }
    throw error;
  }

  // SUCCESS UPDATE自体が失敗した場合はTriggerを失敗扱いにする（既存Triggerと同じ）。
  await batchLogRepository.finishJobRunSuccess(logId, new Date().toISOString());

  context.log(
    `[DIAG][JOB-00B][SUCCESS][invocationId=${context.invocationId}] durationMs=${Date.now() - startedAt}`,
  );
  context.log(
    `[job00SyncMasterTimerB] 完了: usersSynced=${result.usersSynced} relationsSynced=${result.relationsSynced}`,
  );
}

// cronは既存のjob00SyncMasterTimerと同じ（WEBSITE_TIME_ZONE前提でJSTの00:50）。
app.timer("job00SyncMasterTimerB", {
  schedule: "0 50 0 * * *",
  handler: job00SyncMasterTimerB,
});
