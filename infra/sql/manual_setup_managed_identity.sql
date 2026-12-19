-- ============================================================================
-- NiceCatch AI - Managed Identity データベースユーザー作成（一回限りの手順）
-- 対応：JOB-01 Azure SQL永続化
--
-- 【重要】このファイルはBicep・アプリケーションのデプロイパイプラインには
-- 含まれない。以下の条件を満たした上で、人間が一度だけ手動実行することを想定する。
--
-- 実行対象データベース：nicecatchdb（infra/bicep/main.bicepのsqlDatabase.name）
-- 実行主体：infra/bicep/main.bicepで設定したAzure AD管理者
--          （sqlAadAdminLogin/sqlAadAdminObjectIdに対応するプリンシパル）としてログインした
--          Azure Data Studio・SSMS等のクライアント。SQL認証（sqlAdminLogin）ではこの
--          CREATE USER FROM EXTERNAL PROVIDERは実行できない（AAD認証接続が必要）。
-- 前提：infra/bicep/main.bicepのsqlAadAdminリソースが先にデプロイ済みであること。
--
-- 【本ファイルはこのセッションでは実行していない。実行未確認】
-- ============================================================================

-- Function AppのManaged Identity名（Bicepのfunctionapp名。例：func-nicecatch-dev）を
-- 外部プロバイダ（Entra ID）のユーザーとしてデータベースに作成する。
-- <FUNCTION_APP_NAME>は実際のデプロイ時のリソース名に置き換えること。
CREATE USER [<FUNCTION_APP_NAME>] FROM EXTERNAL PROVIDER;
GO

-- 必要最小限の権限のみ付与する（DDL権限・db_owner等は付与しない）。
-- MERGE文の実行に必要な権限：ターゲットテーブルへのSELECT・INSERT・UPDATE
-- （公式ドキュメントで確認済み。DELETE句を使わないため、DELETE権限は付与しない）。
GRANT SELECT, INSERT, UPDATE ON dbo.T_CHANNEL_FETCH_STATUS TO [<FUNCTION_APP_NAME>];
GO

-- ============================================================================
-- 追記：Web AppのManaged Identity（Better Auth用）
--
-- 【背景】Better Auth（packages/web/lib/auth.ts）がAzure SQL上のuser・session・
-- account・verificationテーブル（infra/sql/007_better_auth_tables.sql）へ
-- 接続するために必要。上記のFunction Appと同じ手順・同じ実行条件（Azure AD管理者
-- としてのAAD認証接続が必要）で、Web App側にも同様の手動実行が必要となる。
--
-- 実行対象データベース：nicecatchdb
-- <WEB_APP_NAME>は実際のデプロイ時のリソース名（例：web-nicecatch-dev）に置き換えること。
--
-- 【本ファイルはこのセッションでは実行していない。実行未確認】
-- ============================================================================

CREATE USER [<WEB_APP_NAME>] FROM EXTERNAL PROVIDER;
GO

-- Better Authが必要とする4テーブルへのSELECT・INSERT・UPDATE・DELETE
-- （セッションの作成・更新・失効削除、ユーザー・アカウント・検証トークンの
-- CRUD操作が発生するため、Function App向けより広い権限が必要）。
GRANT SELECT, INSERT, UPDATE, DELETE ON dbo.[user] TO [<WEB_APP_NAME>];
GRANT SELECT, INSERT, UPDATE, DELETE ON dbo.[session] TO [<WEB_APP_NAME>];
GRANT SELECT, INSERT, UPDATE, DELETE ON dbo.[account] TO [<WEB_APP_NAME>];
GRANT SELECT, INSERT, UPDATE, DELETE ON dbo.[verification] TO [<WEB_APP_NAME>];
GO
