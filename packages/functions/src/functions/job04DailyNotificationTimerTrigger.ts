/**
 * JOB-04：本人向け日次通知 本番Timer Trigger。
 * 対応：基本設計書 4.1節（01:40起動）
 *
 * 従来、本Triggerと後続のJOB-06は
 * notificationBatchPlaceholder.ts内の単一Timer関数（暫定cron「6時間ごと」）に
 * 集約されていた（Phase 7）。比較検討の結果、
 * 「起動時刻（01:40／02:00）を正確に表現できない」「JOB-04失敗時にJOB-06が
 * 継続実行されることを、集約構成のままでは構造的に保証できない」という
 * 2つの問題が指摘され、基本設計書4.1節の起動時刻・4.3節の「後続継続」要件を
 * 両立するため、JOB-04とJOB-06を別々のTimer Triggerへ分離した。
 * これにより、Azure FunctionsのTimer Trigger自体が独立した呼び出しであるという
 * 性質により、一方の失敗が他方の起動を妨げないことが、追加の防御コードなしに
 * 構造的に保証される。
 *
 * runJob04DailyNotification（既存の業務ロジック、変更なし）をそのまま呼び出すだけの
 * 配線層である。
 *
 * 【JOB-04が必要とする「本日生成された候補」の取得について】既存のJOB群には
 * 「本日生成された候補」を直接返すメソッドが存在しないため（notificationBatch
 * Placeholder.ts時代からの既知の制約）、findAll()の結果をこの配線層でフィルタする。
 * この最小限のフィルタロジックは、旧notificationBatchPlaceholder.tsから変更せず
 * そのまま移設した。
 */
import { app, InvocationContext, Timer } from "@azure/functions";
import { getAzureSqlPool } from "../lib/azureSqlConnection";
import { EmailService, loadEmailServiceConfigFromEnv } from "../lib/emailService";
import { NotificationService } from "../lib/notificationService";
import { AzureSqlUserRepository } from "../repositories/userRepository";
import { AzureSqlCandidateRepository } from "../repositories/candidateRepository";
import { AzureSqlNotificationHistoryRepository } from "../repositories/notificationHistoryRepository";
import { runJob04DailyNotification } from "../jobs/job04DailyNotification";

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job04DailyNotificationTimer(
  _myTimer: Timer,
  context: InvocationContext,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const businessDate = nowIso.slice(0, 10);

  const userRepository = new AzureSqlUserRepository(getPool);
  const candidateRepository = new AzureSqlCandidateRepository(getPool);
  const notificationHistoryRepository = new AzureSqlNotificationHistoryRepository(getPool);
  const emailService = new EmailService(loadEmailServiceConfigFromEnv());
  const notificationService = new NotificationService(emailService, notificationHistoryRepository);

  // 「本日生成された候補」を返す既存メソッドがないため、findAll()の結果を
  // この配線層でフィルタする（旧notificationBatchPlaceholder.tsから移設。
  // JOB-04の既存業務ロジック自体は変更していない）。
  // 通知履歴のConnectionは、固定値ではなく各候補自身のconnectionIdを渡す
  // （旧実装はDEFAULT_CONNECTION_IDを渡しており、B側候補の履歴書き込みが
  // FK_NOTIFICATION_HISTORY_RECIPIENTに違反していた）。
  const allCandidates = await candidateRepository.findAll();
  const todaysCandidates = allCandidates
    // 論理削除済み（本人削除申請＝FR-604／退職者削除＝FR-608）の候補は
    // 通知しない。既存の日付条件（detectedAt）は変更していない。
    .filter((c) => c.detectedAt.slice(0, 10) === businessDate && c.deletedAt === undefined)
    .map((c) => ({
      candidateId: c.candidateId,
      actorUserId: c.actorUserId,
      connectionId: c.connectionId,
    }));

  const result = await runJob04DailyNotification(
    userRepository,
    notificationService,
    todaysCandidates,
    businessDate,
  );
  context.log(
    `[job04DailyNotificationTimer] sent=${result.sentCount} skipped=${result.skippedDuplicateCount} failed=${result.failedItems.length} candidates=${todaysCandidates.length} businessDate=${businessDate}`,
  );
  // 失敗明細を1件ずつ出す（従来は件数だけで原因が追えなかった）。
  // 出すのは候補ID・宛先ユーザーID・エラー種別・HTTPステータス・エラーコード・
  // リクエストIDのみ。宛先メールアドレス・メール本文・例外オブジェクト全体・
  // ヘッダ一式は出さない（宛先はユーザーIDで識別する）。
  // "sent"はACSが送信処理を受理したことを意味し、受信箱への配信完了は意味しない。
  for (const item of result.failedItems) {
    context.error(
      `[job04DailyNotificationTimer] failed recipientUserId=${item.recipientUserId}` +
        ` candidateIds=${(item.candidateIds ?? []).join("|")}` +
        ` reason=${item.reason} errorKind=${item.errorKind ?? "-"}` +
        ` httpStatus=${item.httpStatus ?? "-"} errorCode=${item.errorCode ?? "-"}` +
        ` requestId=${item.requestId ?? "-"} historyWriteFailed=${item.historyWriteFailed ?? false}`,
    );
  }
}

// 基本設計書4.1節の起動時刻（01:40）をJSTでそのまま表現（WEBSITE_TIME_ZONE前提）。
app.timer("job04DailyNotificationTimer", {
  schedule: "0 40 1 * * *",
  handler: job04DailyNotificationTimer,
});
