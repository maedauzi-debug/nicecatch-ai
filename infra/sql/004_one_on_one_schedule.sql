-- ============================================================================
-- NiceCatch AI - スキーマ変更 No.004
-- 対応：人間判断により確定（JOB-06 管理者ダイジェスト通知の前提データ）
-- 対象：Azure SQL Database
--
-- 001_init_schema.sql・002_channel_fetch_status.sql・
-- 003_candidate_idempotency_channel.sqlの後に実行すること。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- T_ONE_ON_ONE_SCHEDULE（1on1予定：JOB-06が「翌日に1on1予定がある管理者」を
-- 特定するための最小限のデータ）
-- ----------------------------------------------------------------------------
-- 【スコープの記録】人間判断整理により、JOB-06中核バッチが必須として
-- 利用する情報は「管理者識別子」「予定日」の2項目のみと確定した。
-- 以下は現時点で意図的に含めていない（後続の別途仕様確定・別migrationが必要）：
--   - 1on1相手（対象メンバー）ID：通知文言案（8.2節、フェーズ3で確定予定）にのみ
--     登場し、JOB-06の処理記述自体には対象特定・絞り込みへの利用が明記されていない
--   - status等の状態項目、registered_by等の登録者ID、created_at等の監査項目：
--     既存資料に根拠なし
-- UNIQUE制約も、「1管理者につき1日1件」という業務ルールが既存資料に明記されて
-- いないため、意図的に設定していない。
-- ----------------------------------------------------------------------------
CREATE TABLE T_ONE_ON_ONE_SCHEDULE (
    schedule_id     BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    manager_user_id NVARCHAR(100)        NOT NULL,
    schedule_date   DATE                 NOT NULL,
    CONSTRAINT FK_ONE_ON_ONE_SCHEDULE_MANAGER FOREIGN KEY (manager_user_id)
        REFERENCES M_USER(user_id)
);
GO
