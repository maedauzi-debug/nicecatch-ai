/**
 * Azure SQL Databaseへの接続基盤（Managed Identity認証）。
 * 対応：JOB-01のAzure SQL永続化（人間判断により確定：Managed Identity方式・シークレットレス構成）
 *
 * 【設計方針】SQL認証（ユーザー名・パスワード）はアプリケーションへ持たせない。
 * @azure/identity（既存の依存関係。graphClient.tsで使用中のものと同じパッケージ）で
 * Managed Identityからアクセストークンを取得し、mssqlの
 * azure-active-directory-access-token認証方式でAzure SQLへ接続する。
 *
 * 【重要：発見・修正】DefaultAzureCredentialは、環境変数
 * AZURE_CLIENT_ID・AZURE_CLIENT_SECRET・AZURE_TENANT_IDが揃っていると、最初に
 * EnvironmentCredential（Service Principal認証）を試みる（Azure SDK標準の
 * フォールバック順序）。NiceCatchでは、この3つの環境変数はGraph API用のOAuth
 * クライアント情報として
 * 設定されており、Managed Identity用ではない。DefaultAzureCredentialのままだと、
 * SQL接続時にもEnvironmentCredentialが誤って選ばれ、Graph API用のService
 * Principalとしてトークンが発行されてしまう。このトークンのprincipalは、
 * Azure SQL側でManaged Identity用に作成したデータベースユーザー（Function Appの
 * Managed IdentityのSID）とは一致しないため、"Login failed for user
 * '<token-identified principal>'"というエラーになっていた（Azure実機のログで
 * 確認済み）。これはWeb App側のlib/betterAuthMssql.tsで発見・
 * 修正したのと全く同じ根本原因である。DefaultAzureCredentialではなく、
 * Managed Identity認証のみを明示的に使うManagedIdentityCredentialへ変更する。
 */
import { ManagedIdentityCredential } from "@azure/identity";
import sql from "mssql";

/** Azure SQLのトークン要求スコープ（固定値。Microsoft公式のAzure SQL用スコープ） */
const AZURE_SQL_TOKEN_SCOPE = "https://database.windows.net/.default";

export interface AzureSqlConnectionConfig {
  /** SQLサーバーのFQDN（例：sql-xxxxx.database.windows.net）。パスワード等は含まない */
  server: string;
  database: string;
}

let poolPromise: Promise<sql.ConnectionPool> | undefined;

/**
 * Managed Identityのアクセストークンを使ってAzure SQLへの接続プールを取得する。
 * 一度作成したプールはプロセス内で使い回す（呼び出しのたびに新規接続しない）。
 */
export async function getAzureSqlPool(
  config: AzureSqlConnectionConfig,
): Promise<sql.ConnectionPool> {
  if (poolPromise) return poolPromise;

  poolPromise = (async () => {
    const credential = new ManagedIdentityCredential();
    const tokenResponse = await credential.getToken(AZURE_SQL_TOKEN_SCOPE);
    if (!tokenResponse) {
      throw new Error(
        "Managed Identityからのアクセストークン取得に失敗しました。Azure環境（Managed Identityが" +
          "有効なFunction App等）以外での実行、またはAzure側の権限設定不足の可能性があります。",
      );
    }

    const pool = new sql.ConnectionPool({
      server: config.server,
      database: config.database,
      port: 1433,
      options: {
        encrypt: true,
      },
      authentication: {
        type: "azure-active-directory-access-token",
        options: {
          token: tokenResponse.token,
        },
      },
    });

    return pool.connect();
  })();

  return poolPromise;
}

/** テスト用：プールの状態をリセットする（実DB接続テストでは使用しない想定） */
export function resetAzureSqlPoolForTesting(): void {
  poolPromise = undefined;
}
