/**
 * JOB-00：マスタ同期 本番Timer Trigger。
 * 対応：基本設計書 4.1節（00:50起動）
 *
 * 【このTriggerの責務】Timer起動を受け取り、既存の業務ロジック（runJob00、
 * packages/functions/src/jobs/job00SyncMaster.ts）が必要とするRepository・
 * Graph Clientインスタンスを構築して呼び出すだけの配線層である。
 * runJob00自体のロジック（エラー処理方針Q1・Q2を含む）は一切変更していない。
 *
 * 【Graph認証】既存のjob01VerificationHttpTrigger.tsと同じ、Client Secret方式
 * （要件定義書8.1節・8.4節）を踏襲する。新しいアプリ登録・新しいシークレット発行は
 * 行わない（AZURE_TENANT_ID・AZURE_CLIENT_ID・AZURE_CLIENT_SECRETを再利用）。
 *
 * 【タイムゾーン】確認結果に基づき、WEBSITE_TIME_ZONE（Windows：
 * "Tokyo Standard Time"を想定。実機のtzutil出力での最終確認は未実施）を
 * Function App側で設定する前提で、cronは
 * 基本設計書の起動時刻（00:50 JST）をそのまま反映する。
 *
 * 【診断計測について】調査で、JOB-00/JOB-01について
 * Application Insights等の受動的観測だけではFunction本体への到達有無を
 * 直接確認できなかったため、最小限の診断ログ（[DIAG][JOB-00][...]）を追加した。
 * これは原因を推測・修正するものではなく、9/14以降の自然実行時に「Function
 * 本体に実際に入ったか」を直接観測するための計測である。業務ロジック
 * （runJob00の呼び出し方・エラー処理方針）は一切変更していない。
 *
 * 基本設計書4.3節
 * 「JOB-00：失敗時の後続＝後続を中止」を実現するため、T_BATCH_LOGへ実行状態
 * （running→success/failed）を記録する。RUNNING INSERT自体が失敗した場合は
 * runJob00を呼ばずにTriggerを失敗させる（T_BATCH_LOGへ記録できない状態で
 * マスタ更新を開始しない、確定した方針）。SUCCESS UPDATE失敗時も
 * Triggerを失敗扱いにする（RUNNINGが残ることでJOB-01が安全側＝SKIPへ倒れる）。
 * FAILED UPDATE自体が失敗しても、runJob00が投げた元の例外を握りつぶさず
 * そのままrethrowする（元の業務例外を優先する）。runJob00本体・エラー処理
 * 方針（Q1・Q2）は一切変更していない。
 */
import { app, InvocationContext, Timer } from "@azure/functions";
import { getGraphClient } from "@nicecatch/shared";
import { getAzureSqlPool } from "../lib/azureSqlConnection";
import { AzureSqlUserRepository } from "../repositories/userRepository";
import { AzureSqlOrgRelationRepository } from "../repositories/orgRelationRepository";
import { AzureSqlBatchLogRepository } from "../repositories/batchLogRepository";
import { runJob00 } from "../jobs/job00SyncMaster";
import { DEFAULT_CONNECTION_ID } from "../lib/defaultConnection";

const JOB_NAME = "JOB-00";

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job00SyncMasterTimer(
  _myTimer: Timer,
  context: InvocationContext,
): Promise<void> {
  const startedAt = Date.now();
  context.log(`[DIAG][JOB-00][ENTRY][invocationId=${context.invocationId}]`);

  const tenantId = process.env.AZURE_TENANT_ID;
  const clientId = process.env.AZURE_CLIENT_ID;
  const clientSecret = process.env.AZURE_CLIENT_SECRET;

  if (!tenantId || !clientId || !clientSecret) {
    context.log(`[DIAG][JOB-00][ERROR][invocationId=${context.invocationId}] 環境変数不足`);
    throw new Error(
      "Graph認証に必要な環境変数が不足しています（AZURE_TENANT_ID / AZURE_CLIENT_ID / AZURE_CLIENT_SECRET）。",
    );
  }

  const client = getGraphClient({ tenantId, clientId, clientSecret });
  const userRepository = new AzureSqlUserRepository(getPool);
  const orgRelationRepository = new AzureSqlOrgRelationRepository(getPool);
  const batchLogRepository = new AzureSqlBatchLogRepository(getPool);

  const syncedAtIso = new Date().toISOString();

  // T_BATCH_LOGへRUNNINGを記録できない場合、マスタ更新を開始しない
  // （確定した方針：状態を記録できない状態でM_USER/M_ORG_RELATION
  // の更新を始めると、JOB-01依存制御の前提が崩れるため）。この段階での失敗は
  // 業務例外ではないため、[DIAG][JOB-00][ERROR]の対象とはせず、そのまま伝播させる。
  // T_BATCH_LOG.connection_id（NOT NULL）のため、暫定の固定Connection IDを渡す。
  const logId = await batchLogRepository.startJobRun(JOB_NAME, syncedAtIso, DEFAULT_CONNECTION_ID);

  context.log(`[DIAG][JOB-00][START][invocationId=${context.invocationId}]`);

  let result;
  try {
    result = await runJob00({
      connectionId: DEFAULT_CONNECTION_ID, // runJob00のパラメータ化に伴う引数追加（挙動は変更なし）
      client,
      userRepository,
      orgRelationRepository,
      syncedAtIso,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    context.log(
      `[DIAG][JOB-00][ERROR][invocationId=${context.invocationId}] durationMs=${Date.now() - startedAt} message=${message}`,
    );
    // FAILED UPDATE自体が失敗しても、元のrunJob00例外を握りつぶさない
    //。UPDATE失敗はログにのみ残す。
    try {
      await batchLogRepository.finishJobRunFailed(logId, new Date().toISOString(), message);
    } catch (updateError) {
      const updateMessage = updateError instanceof Error ? updateError.message : "unknown error";
      context.log(
        `[DIAG][JOB-00][ERROR][invocationId=${context.invocationId}] T_BATCH_LOG FAILED更新にも失敗: ${updateMessage}`,
      );
    }
    throw error;
  }

  // SUCCESS UPDATE自体が失敗した場合はTriggerを失敗扱いにする
  //。
  await batchLogRepository.finishJobRunSuccess(logId, new Date().toISOString());

  context.log(
    `[DIAG][JOB-00][SUCCESS][invocationId=${context.invocationId}] durationMs=${Date.now() - startedAt}`,
  );
  context.log(
    `[job00SyncMasterTimer] 完了: usersSynced=${result.usersSynced} relationsSynced=${result.relationsSynced}`,
  );
}

// 【cronについて】"0 50 0 * * *" は基本設計書4.1節の起動時刻（00:50）を、
// WEBSITE_TIME_ZONE設定（Tokyo Standard Time想定）を前提にJSTとしてそのまま
// 表現したものである。UTC変換は行っていない。
// WEBSITE_TIME_ZONEが実際にAzure環境へ設定されるまでは、このcronはUTC 00:50
// として解釈される点に注意。
app.timer("job00SyncMasterTimer", {
  schedule: "0 50 0 * * *",
  handler: job00SyncMasterTimer,
});
