/**
 * JOB-01実機検証用HTTP Trigger Bテナント用。
 *
 * 【位置づけ】job01VerificationHttpTrigger.ts（Aテナント用）の複製である。処理・
 * アクセス制御（authLevel: 'function'）・エラー時に内部情報をレスポンスへ出さない方針は
 * 既存と同じ。違いは次の点のみ：
 *   1. Connection ID：CONNECTION_ID_B（defaultConnection.ts。値は仮）
 *   2. Function名・handler名（job01VerificationB）。呼び出しパスもこの名前になる。
 *   3. Graph認証の環境変数（下記）
 *
 * 【Graph認証】Bテナント専用の環境変数（AZURE_TENANT_ID_JOB01B / AZURE_CLIENT_ID_JOB01B /
 * AZURE_CLIENT_SECRET_JOB01B）を使う。Aテナント用のjob01Verificationが読む
 * AZURE_*_JOB01（Bサフィックスなし）とは別の変数のため、A/Bの認証情報は独立している。
 * 値（Secret）はログ・レスポンスへ出力しない。
 */
import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { getGraphClient } from "@nicecatch/shared";
import { runJob01 } from "../jobs/job01FetchMessages";
import { AzureSqlCandidateRepository } from "../repositories/candidateRepository";
import { AzureSqlTargetChannelRepository } from "../repositories/targetChannelRepository";
import { AzureSqlChannelFetchStatusRepository } from "../repositories/channelFetchStatusRepository";
import { AzureSqlUserRepository } from "../repositories/userRepository";
import { createGuestUserChecker } from "../lib/guestFilter";
import { getAzureSqlPool } from "../lib/azureSqlConnection";
import { CONNECTION_ID_B } from "../lib/defaultConnection";

const SELF_REVIEW_PERIOD_DAYS = 3; // 既存Triggerと同じ確定値

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job01VerificationB(
  _request: HttpRequest,
  context: InvocationContext,
): Promise<HttpResponseInit> {
  const tenantId = process.env.AZURE_TENANT_ID_JOB01B;
  const clientId = process.env.AZURE_CLIENT_ID_JOB01B;
  const clientSecret = process.env.AZURE_CLIENT_SECRET_JOB01B;

  if (!tenantId || !clientId || !clientSecret) {
    // どの環境変数が未設定かの名前のみをログへ出す。値（Secret自体）は出力しない。
    context.error(
      "[job01VerificationB] Graph認証に必要な環境変数が不足しています（AZURE_TENANT_ID_JOB01B / AZURE_CLIENT_ID_JOB01B / AZURE_CLIENT_SECRET_JOB01B）。",
    );
    return {
      status: 500,
      jsonBody: { error: "Graph認証に必要な環境変数が設定されていません。" },
    };
  }

  try {
    const client = getGraphClient({ tenantId, clientId, clientSecret });
    const candidateRepository = new AzureSqlCandidateRepository(getPool);
    const targetChannelRepository = new AzureSqlTargetChannelRepository(getPool);
    const channelFetchStatusRepository = new AzureSqlChannelFetchStatusRepository(getPool);
    const userRepository = new AzureSqlUserRepository(getPool);
    const guestUserIds = await userRepository.findGuestUserIds();
    const guestChecker = createGuestUserChecker(guestUserIds);

    const result = await runJob01({
      connectionId: CONNECTION_ID_B,
      client,
      targetChannelRepository,
      channelFetchStatusRepository,
      repository: candidateRepository,
      selfReviewPeriodDays: SELF_REVIEW_PERIOD_DAYS,
      guestChecker,
      executedAtIso: new Date().toISOString(),
    });

    context.log(`[job01VerificationB] 成功: channelsProcessed=${result.channelsProcessed}`);

    return {
      status: 200,
      jsonBody: {
        channelsProcessed: result.channelsProcessed,
        perChannelResults: result.perChannelResults.map((r) => ({
          teamId: r.teamId,
          channelId: r.channelId,
          messagesProcessed: r.messagesProcessed,
          repliesProcessed: r.repliesProcessed,
          piiMaskedCount: r.piiMaskedCount,
          guestExcludedCount: r.guestExcludedCount,
          candidatesRegistered: r.candidatesRegistered,
          duplicatesSkipped: r.duplicatesSkipped,
          analysisFailed: r.analysisFailed,
          registrationFailed: r.registrationFailed,
        })),
      },
    };
  } catch (error) {
    // 既存Triggerと同じ方針：エラーはmessageのみを扱い、内部情報（トークン等）を
    // レスポンス・ログへ出さない。
    const message = error instanceof Error ? error.message : "unknown error";
    context.error(`[job01VerificationB] JOB-01実行中にエラーが発生しました: ${message}`);
    return {
      status: 500,
      jsonBody: { error: "JOB-01の実行に失敗しました。詳細はサーバーログを確認してください。" },
    };
  }
}

app.http("job01VerificationB", {
  methods: ["POST"],
  authLevel: "function",
  handler: job01VerificationB,
});
