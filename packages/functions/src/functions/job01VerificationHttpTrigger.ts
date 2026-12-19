/**
 * JOB-01実機検証用HTTP Trigger。
 *
 * 【スコープ】監査で、JOB-01〜03本体は実装済みだが、Azure実機で
 * 呼び出すTrigger（実行経路）が存在しないことが確認された。本ファイルは、
 * その検証用の最小入口を提供する。正式な定期実行・本番運用Triggerではない
 *。
 *
 * 【責務】このTriggerはHTTPリクエストの受信・既存の依存関係（Repository・
 * Graph Client）の組み立て・runJob01の呼び出し・結果のHTTPレスポンス化のみを
 * 行う。JOB-01・JOB-02・JOB-03の業務ロジックは一切再実装していない
 * （既存のrunJob01／その内部で呼ばれるrunJob02／registerCandidatesを、
 * そのままimportして呼び出すのみ）。
 *
 * 【Graph認証方式】要件定義書8.1節・8.4節の通りClient Secret方式。
 * 調査で、Web AppとFunction Appが同一のEntra IDアプリ（graphAppClientId）
 * を共有していることを確認済みのため、新しいアプリ登録・新しいシークレット発行は
 * 行わず、既存のentra-web-client-secret（Key Vault、Web App用に既に登録済み）を
 * Function App側でも参照する（Bicepへ最小追加：AZURE_CLIENT_SECRET
 * App SettingとfunctionAppKeyVaultRoleAssignment）。Managed IdentityでのGraph API
 * 認証への変更は行っていない（既存のClientSecretCredentialベースの
 * getGraphClientをそのまま利用）。
 *
 * 【アクセス制御】authLevel: 'function'（Azure Functions標準機能）とする。
 * 関数キーを知らない第三者からは呼び出せない。新しい認証方式の考案ではなく、
 * Azure Functionsの既存の標準機能を利用するのみ。
 *
 * 【JOB-03のAnalyzerについて】registerCandidatesはanalyzer未指定時、既存の
 * createStubAnalyzer()を使う。本Triggerも
 * analyzerを指定しないため、この検証でもStubAnalyzerが使われる。Azure OpenAI
 * 等への接続は今回のスコープ外（指示により変更禁止）。
 *
 * 【ゲスト判定について】修正済み。JOB-00（マスタ同期）が
 * Entra IDのuserTypeを基にM_USER.is_guestへ同期済みのデータを、
 * userRepository.findGuestUserIds()経由で読み出し、createGuestUserCheckerへ
 * 渡す（基本設計書4.2節「処理6：ゲスト除外」の「M_USER.is_guestを参照して
 * 判定する」という記述に対応）。JOB-01でGraph APIへ新たに問い合わせる方式には
 * 変更していない（JOB-00・JOB-01の既存の責務分担を維持）。ゲストフィルタリングの
 * ロジック自体（guestFilter.ts）は変更していない。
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
import { DEFAULT_CONNECTION_ID } from "../lib/defaultConnection";

const SELF_REVIEW_PERIOD_DAYS = 3; // 既存の確定値（demo/simulateJob02Pipeline.ts等で使用済み）を再利用

function getPool() {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) {
    throw new Error("環境変数 AZURE_SQL_SERVER / AZURE_SQL_DATABASE が設定されていません");
  }
  return getAzureSqlPool({ server, database });
}

export async function job01Verification(
  _request: HttpRequest,
  context: InvocationContext,
): Promise<HttpResponseInit> {
  const tenantId = process.env.AZURE_TENANT_ID_JOB01;
  const clientId = process.env.AZURE_CLIENT_ID_JOB01;
  const clientSecret = process.env.AZURE_CLIENT_SECRET_JOB01;

  if (!tenantId || !clientId || !clientSecret) {
    // 【重要】どの環境変数が未設定かの名前のみをログへ出す。値（Secret自体）は
    // 一切ログ・レスポンスへ出力しない。
    context.error(
      "[job01Verification] Graph認証に必要な環境変数が不足しています（AZURE_TENANT_ID_JOB01 / AZURE_CLIENT_ID_JOB01 / AZURE_CLIENT_SECRET_JOB01）。",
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
      connectionId: DEFAULT_CONNECTION_ID, // T_CANDIDATE系へのINSERTに使う（暫定の固定値）
      client,
      targetChannelRepository,
      channelFetchStatusRepository,
      repository: candidateRepository,
      selfReviewPeriodDays: SELF_REVIEW_PERIOD_DAYS,
      guestChecker,
      executedAtIso: new Date().toISOString(),
    });

    context.log(`[job01Verification] 成功: channelsProcessed=${result.channelsProcessed}`);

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
    // 【重要】既存JOBのエラーをここで握り潰さない。ただし、エラーオブジェクトを
    // そのままレスポンス・ログへ出すと、内部にアクセストークン等が含まれる
    // 可能性があるため、messageのみを扱う（既存JOBの例外はErrorインスタンスの
    // message文字列のみで構成される想定。トークン自体をthrowする実装ではない
    // ことは既存コードの確認範囲内では見られなかったが、念のためmessageのみ
    // 抽出する）。
    const message = error instanceof Error ? error.message : "unknown error";
    context.error(`[job01Verification] JOB-01実行中にエラーが発生しました: ${message}`);
    return {
      status: 500,
      jsonBody: { error: "JOB-01の実行に失敗しました。詳細はサーバーログを確認してください。" },
    };
  }
}

app.http("job01Verification", {
  methods: ["POST"],
  authLevel: "function",
  handler: job01Verification,
});
