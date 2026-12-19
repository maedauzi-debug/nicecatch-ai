/**
 * Better Auth用のAzure SQL接続（Managed Identity認証、Kysely MssqlDialect経由）。
 * 対応：人間判断（Better Authへ永続的なdatabaseを接続する方針を選択）。
 *
 * 接続生成（Managed Identityトークンの取得・Tedious接続）とDialect生成は、
 * Web共通のDB接続基盤（lib/db.ts）へ移した。このモジュールはBetter Auth用のDialectを
 * 返す入口として残し、戻り値・挙動（環境変数未設定時はundefined、設定時はMssqlDialect）は
 * 変更していない。Better Authは受け取ったDialectから自身のKyselyインスタンス（接続プール）を
 * 生成するため、業務Repository用のプール（lib/db.tsのgetWebDb）とは共有しない
 * （共有しない理由はlib/db.tsの冒頭コメントを参照）。
 *
 * 【Azure側の前提条件（重要・未整備の可能性）】functions側の同種の実装と同じく、
 * Azure SQL Server側にAzure AD管理者が設定され、かつWeb AppのManaged Identityに
 * 対してCREATE USER FROM EXTERNAL PROVIDER等でデータベースアクセス権が付与されて
 * いる必要がある。これはこのモジュール単体では解決できない、Azure実機側の
 * インフラ設定であり、人間判断・人間作業が必要な事項として別途報告する。
 *
 * 【重要：発見・修正】DefaultAzureCredentialは、環境変数
 * AZURE_CLIENT_ID・AZURE_CLIENT_SECRET・AZURE_TENANT_IDが揃っていると、最初に
 * EnvironmentCredential（Service Principal認証）を試みる（Azure SDK標準の
 * フォールバック順序）。しかしNiceCatchでは、この3つの環境変数はEntra ID
 * ログイン用のOAuthクライアント情報（lib/auth.tsのsocialProviders.microsoft）
 * として設定されており、Managed Identity用ではない。変数名がAzure SDKの標準名と
 * 偶然一致してしまうため、DefaultAzureCredentialが誤ってこれをService Principal
 * の資格情報とみなし、Microsoft Entra ID側の認証（AADSTS7000215）に失敗していた
 * （Azure実機のログで確認済み）。
 * これを避けるため、DefaultAzureCredentialではなく、Managed Identity認証のみを
 * 明示的に使うManagedIdentityCredentialを使用する（lib/db.tsで生成）。
 */
import type { MssqlDialect } from "kysely";
import { createAzureSqlMssqlDialect } from "./db";

export function createBetterAuthMssqlDialect(): MssqlDialect | undefined {
  return createAzureSqlMssqlDialect();
}
