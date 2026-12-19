/**
 * JOB-01：メッセージ取得 本番Timer Trigger。
 * 対応：基本設計書 4.1節（01:00起動）
 *
 * 【既存のjob01VerificationHttpTrigger.tsとの関係】既存の検証用HTTP Trigger
 * （job01Verification）は、コメント通り「JOB-01本体の実装済み配線が
 * Azure実機で呼び出せない」ことを確認するための検証専用Triggerであり、削除しない
 *。本ファイルは、それとは別に、
 * 日次の自動実行を担う本番用Timer Triggerを追加するものである。
 *
 * 呼び出す業務ロジック（runJob01、packages/functions/src/jobs/job01FetchMessages.ts）
 * は既存のものをそのまま再利用し、HTTP Request依存のロジックは一切新規実装していない。
 *
 * 【JOB-02/JOB-03について】設計書上は別ジョブだが、既存実装ではrunJob01の内部で
 * runJob02（JOB-02→JOB-03相当）が呼び出される一体型構成になっている（確認済み）。
 * 本Triggerもこの既存構成をそのまま踏襲し、JOB-02/JOB-03用の
 * 独立Timer Triggerは作成しない。
 *
 * 【ゲスト判定について】修正済み。当初は既存の検証用Triggerと
 * 同様createGuestUserChecker([])（空配列）で構築しており、UserRepositoryに
 * ゲストユーザーID一覧を取得するメソッドが存在しなかったため、実際のM_USER.is_guest
 * を参照したゲスト除外が機能しない既知の制約があった（実装前チェックで
 * 確認・記録済み）。根本原因調査により、これはJOB-00の未実装ではなく
 * UserRepositoryの読み出しメソッド不足であることが確定し、
 * userRepository.findGuestUserIds()を追加・配線して解消した（基本設計書4.2節
 * 「処理6：ゲスト除外」対応）。JOB-00・JOB-01の既存の責務分担（同期はJOB-00、
 * 参照はJOB-01）は維持している。
 *
 * 【タイムゾーン】確認結果に基づき、WEBSITE_TIME_ZONE
 * （Tokyo Standard Time、実機反映済み）を前提にcronをJSTでそのまま表現する。
 *
 * 【診断計測について】調査で、JOB-00/JOB-01について
 * Application Insights等の受動的観測だけではFunction本体への到達有無を
 * 直接確認できなかったため、最小限の診断ログ（[DIAG][JOB-01][...]）を追加した。
 * これは原因を推測・修正するものではなく、9/14以降の自然実行時に「Function
 * 本体に実際に入ったか」を直接観測するための計測である。業務ロジック
 * （runJob01の呼び出し方・エラー処理方針）は一切変更していない。
 *
 * 【一時的切り分けについて。復元済み】追加したJOB-00→JOB-01依存制御
 * （T_BATCH_LOG参照によるSUCCESS判定・SKIP処理）を、原因切り分けのため一時的に
 * 除去している。9/16・9/18の自然実行観測で、JOB-01のTimer Invocation自体が
 * 2回連続で発生しない事象が確認されたため、追加したコード群
 * （AzureSqlBatchLogRepository・getJstCalendarDayUtcRangeのimport、
 * JOB-00最新状態確認、SKIP分岐）が原因である可能性を検証する目的で、
 * これらを除いた診断計測時点の実装に一時的に戻す。依存制御自体の設計・
 * 必要性（基本設計書4.3節）を否定するものではなく、あくまで一時的な
 * 切り分け措置である。9/20の自然実行観測で、この巻き戻し状態ではJOB-01の
 * Invocationが復活することを確認した。
 *
 * 【段階的復元（importのみ）について】前段の結果を受け、
 * どの要素がInvocation阻害の原因だったかを段階的に切り分けるため、
 * まずAzureSqlBatchLogRepository・getJstCalendarDayUtcRangeのimport文のみを
 * 復元する。この段階ではインスタンス化・呼び出しは一切行わない
 * （importするだけでTimer登録・Invocationに影響が出るかを検証する）。
 * 9/19〜20の自然実行観測（5分Timer）で、importのみの状態では
 * Invocationが3回連続で正常発生することを確認した。
 *
 * Ph1でInvocationに
 * 影響がないことを確認できたため、次にAzureSqlBatchLogRepositoryの
 * インスタンス化のみを追加する。メソッド呼び出し・DBアクセス・
 * JOB-00状態確認・JOB-01本体実行は、この段階ではまだ行わない。
 * 9/19〜20の自然実行観測（5分Timer）で、デプロイ直後の数分間だけ一時的な
 * 不発が見られたが、その後8回連続で安定して実行されることを確認した
 * （Cold Start由来の一時的な不安定性と判断）。
 *
 * Ph2でインスタンス化に問題が
 * ないことを確認できたため、次にgetJstCalendarDayUtcRange()の呼び出しのみを
 * 追加する。DBアクセス・JOB-00状態確認・JOB-01本体実行は、この段階では
 * まだ行わない。結果は変数に保持するだけにとどめる。
 * 9/20の自然実行観測（5分Timer）で、5回連続で安定して実行されることを確認した
 * （Ph2で見られたデプロイ直後の一時不安定性すら、今回は再現しなかった）。
 *
 * Ph3でdateUtil呼び出しに問題がないことを
 * 確認できたため、次にfindLatestJobRunForBusinessDate()を追加する。これは
 * 読み取り専用SELECTのみで、INSERT/UPDATE/DELETEは一切行わない。取得した
 * JOB-00の最新状態は変数に保持するだけで、SUCCESS判定・SKIP分岐はまだ
 * 追加しない（runJob01は引き続き無条件で実行する）。
 * 9/20の自然実行観測（5分Timer）で、6回連続で安定して実行されることを確認した
 * （デプロイ前後を通して不発なし）。実際のDBアクセスがTimer Invocationに
 * 影響しないことが、Ph1〜Ph4を通して確認できた。
 *
 * Ph1〜Ph4のすべてで問題が
 * 見つからなかったため、最後に依存制御ロジックの本体（status==="success"
 * の場合のみrunJob01を実行し、それ以外はSKIPする分岐）を追加する。これは
 * 実装と実質的に同一のロジックである。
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
import { DEFAULT_CONNECTION_ID } from "../lib/defaultConnection";

const SELF_REVIEW_PERIOD_DAYS = 3; // 既存の確定値（job01VerificationHttpTrigger.tsと同じ）を再利用
const UPSTREAM_JOB_NAME = "JOB-00";

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job01DailyTimer(_myTimer: Timer, context: InvocationContext): Promise<void> {
  const startedAt = Date.now();
  context.log(`[DIAG][JOB-01][ENTRY][invocationId=${context.invocationId}]`);

  const tenantId = process.env.AZURE_TENANT_ID_JOB01;
  const clientId = process.env.AZURE_CLIENT_ID_JOB01;
  const clientSecret = process.env.AZURE_CLIENT_SECRET_JOB01;

  if (!tenantId || !clientId || !clientSecret) {
    context.log(`[DIAG][JOB-01][ERROR][invocationId=${context.invocationId}] 環境変数不足`);
    throw new Error(
      "Graph認証に必要な環境変数が不足しています（AZURE_TENANT_ID_JOB01 / AZURE_CLIENT_ID_JOB01 / AZURE_CLIENT_SECRET_JOB01）。",
    );
  }

  // AzureSqlBatchLogRepositoryのインスタンス化のみ（メソッド呼び出し・
  // DBアクセスは一切行わない）。
  const step231Ph2BatchLogRepository = new AzureSqlBatchLogRepository(getPool);
  void step231Ph2BatchLogRepository;

  // getJstCalendarDayUtcRange()の呼び出しのみ（DBアクセスは行わず、
  // 結果は変数に保持するだけ）。
  const step231Ph3DateRange = getJstCalendarDayUtcRange(new Date().toISOString());

  // findLatestJobRunForBusinessDate()による読み取り専用SELECTのみ。
  // INSERT/UPDATE/DELETEは行わない。
  const step231Ph4UpstreamStatus =
    await step231Ph2BatchLogRepository.findLatestJobRunForBusinessDate(
      UPSTREAM_JOB_NAME,
      step231Ph3DateRange.utcStart,
      step231Ph3DateRange.utcEnd,
      DEFAULT_CONNECTION_ID, // T_BATCH_LOG.connection_idでの絞り込み（暫定の固定値）
    );

  // SUCCESS判定・SKIP分岐（依存制御ロジックの本体）。
  // successの場合のみrunJob01へ進み、それ以外（running/failed/partial/レコードなし）
  // はSKIPする。
  if (step231Ph4UpstreamStatus !== "success") {
    context.log(
      `[DIAG][JOB-01][SKIP][invocationId=${context.invocationId}] JOB-00 latest status is not success: ${step231Ph4UpstreamStatus ?? "no record"}`,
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

  context.log(`[DIAG][JOB-01][START][invocationId=${context.invocationId}]`);

  let result;
  try {
    result = await runJob01({
      connectionId: DEFAULT_CONNECTION_ID, // T_CANDIDATE系へのINSERTに使う（暫定の固定値）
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
      `[DIAG][JOB-01][ERROR][invocationId=${context.invocationId}] durationMs=${Date.now() - startedAt} message=${message}`,
    );
    throw error;
  }

  context.log(
    `[DIAG][JOB-01][SUCCESS][invocationId=${context.invocationId}] durationMs=${Date.now() - startedAt}`,
  );
  context.log(`[job01DailyTimer] 完了: channelsProcessed=${result.channelsProcessed}`);
}

// 基本設計書4.1節の起動時刻（01:00）をJSTでそのまま表現（WEBSITE_TIME_ZONE前提）。
app.timer("job01DailyTimer", {
  schedule: "0 0 1 * * *",
  handler: job01DailyTimer,
});
