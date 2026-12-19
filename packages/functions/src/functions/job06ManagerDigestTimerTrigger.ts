/**
 * JOB-06：管理者ダイジェスト通知 本番Timer Trigger。
 * 対応：基本設計書 4.1節（02:00起動）
 *
 * job04DailyNotificationTimerTrigger.tsの冒頭コメントを
 * 参照。旧notificationBatchPlaceholder.ts（JOB-04/06集約、暫定cron「6時間ごと」）
 * から、検討結果に基づき本Triggerとして分離した。
 *
 * runJob06ManagerDigest・sendManagerDigestNotifications（既存の業務ロジック、
 * 変更なし）をそのまま呼び出すだけの配線層である。
 */
import { app, InvocationContext, Timer } from "@azure/functions";
import { getAzureSqlPool } from "../lib/azureSqlConnection";
import { EmailService, loadEmailServiceConfigFromEnv } from "../lib/emailService";
import { NotificationService } from "../lib/notificationService";
import { AzureSqlUserRepository } from "../repositories/userRepository";
import { AzureSqlCandidateRepository } from "../repositories/candidateRepository";
import { AzureSqlOrgRelationRepository } from "../repositories/orgRelationRepository";
import { AzureSqlOneOnOneScheduleRepository } from "../repositories/oneOnOneScheduleRepository";
import { AzureSqlNotificationHistoryRepository } from "../repositories/notificationHistoryRepository";
import { runJob06ManagerDigest, sendManagerDigestNotifications } from "../jobs/job06ManagerDigest";
import { addCalendarDays } from "../lib/dateUtil";

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job06ManagerDigestTimer(
  _myTimer: Timer,
  context: InvocationContext,
): Promise<void> {
  const nowIso = new Date().toISOString();

  const userRepository = new AzureSqlUserRepository(getPool);
  const candidateRepository = new AzureSqlCandidateRepository(getPool);
  const orgRelationRepository = new AzureSqlOrgRelationRepository(getPool);
  const oneOnOneScheduleRepository = new AzureSqlOneOnOneScheduleRepository(getPool);
  const notificationHistoryRepository = new AzureSqlNotificationHistoryRepository(getPool);
  const emailService = new EmailService(loadEmailServiceConfigFromEnv());
  const notificationService = new NotificationService(emailService, notificationHistoryRepository);

  const allCandidates = await candidateRepository.findAll();

  // JOB-06：翌日の1on1予定を基準に管理者ダイジェストを生成・送信する（既存ロジック、変更なし）。
  const digestResult = await runJob06ManagerDigest(
    oneOnOneScheduleRepository,
    orgRelationRepository,
    allCandidates,
    nowIso,
  );
  const digestDate = addCalendarDays(nowIso, 1).slice(0, 10);
  // 通知履歴のConnectionは、固定値ではなく各ダイジェスト（1on1予定）の
  // connectionIdを使う（sendManagerDigestNotifications内で決定）。
  const result = await sendManagerDigestNotifications(
    userRepository,
    notificationService,
    digestResult,
    digestDate,
  );
  context.log(
    `[job06ManagerDigestTimer] sent=${result.sentCount} skipped=${result.skippedDuplicateCount} failed=${result.failedItems.length} digestDate=${digestDate}`,
  );
  // JOB-04と同じ方針で失敗明細を出す（出す項目・出さない項目も同じ）。
  for (const item of result.failedItems) {
    context.error(
      `[job06ManagerDigestTimer] failed managerUserId=${item.managerUserId}` +
        ` reason=${item.reason} errorKind=${item.errorKind ?? "-"}` +
        ` httpStatus=${item.httpStatus ?? "-"} errorCode=${item.errorCode ?? "-"}` +
        ` requestId=${item.requestId ?? "-"} historyWriteFailed=${item.historyWriteFailed ?? false}`,
    );
  }
}

// 基本設計書4.1節の起動時刻（02:00）をJSTでそのまま表現（WEBSITE_TIME_ZONE前提）。
app.timer("job06ManagerDigestTimer", {
  schedule: "0 0 2 * * *",
  handler: job06ManagerDigestTimer,
});
