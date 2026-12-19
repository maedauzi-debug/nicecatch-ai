-- ============================================================================
-- NiceCatch AI - スキーマ変更 No.009（baseline 記録）
-- 対応：Connection / Organization / Membership および
--       connection_id 関連定義の記録）
-- 対象：Azure SQL Database
-- 前提ファイル：001〜008
-- ============================================================================
-- 【このファイルの位置づけ】
-- 過去に実DB（nicecatchdb）に適用されたスキーマ変更は、DDL原文がリポジトリに
-- 残っていない。本ファイルは当時の原文を復元したものではない。
-- 2026-09-26 に実DBから READ ONLY で取得した現在の構造
--   ・取得（Block 0）：2026-09-26T03:50:06Z
--   ・補足取得    ：2026-09-26T03:56:18Z
-- を、001〜008 適用済みのDBに対する差分として記述した baseline である。
-- 当時の手順（既存データの移行方法、実行順序等）は未確認であり、
-- 当時から取得時点までの間に本ファイルに現れない変更があったかどうかも確認していない。
-- 本ファイルが対象とする表のうち、connection_id に関係しない列・制約は
-- 001〜008 のとおりとみなしており、実DBとの全列照合は M_USER・T_BATCH_LOG・
-- 本ファイルで新規作成する3表についてのみ行った。
--
-- 【実行について】
-- nicecatchdb には本ファイルの内容が既に存在するため、実行しない。
-- 誤実行防止のため、対象の表・列が既に存在する場合は THROW で停止する。
-- 新規環境（001〜008 のみ適用、業務データ0件）を構築する場合にのみ使用する。
--
-- 【制約名について】
-- 実DBで自動命名（is_system_named = 1）の制約は、本ファイルでも名前を指定しない。
-- そのため新規環境では実DBと異なる自動名になる。実DBでの名前はコメントに記録する。
-- 010 以降では、自動命名の制約を名前で直接指定せず、カタログから取得すること。
--
-- 【照合順序】実DBの対象の文字列列はすべて SQL_Latin1_General_CP1_CI_AS（DB既定値と同じ）。
-- 本ファイルは COLLATE を指定せず、DB既定値に従う。
-- ============================================================================

SET XACT_ABORT ON;
GO

BEGIN TRANSACTION;

DECLARE @pkName SYSNAME, @sql NVARCHAR(MAX);

-- ----------------------------------------------------------------------------
-- 安全装置
-- ----------------------------------------------------------------------------
-- 1) 実DB（本ファイルの内容が既に存在するDB）では実行しない
IF OBJECT_ID(N'dbo.M_ORGANIZATION', N'U') IS NOT NULL
   OR OBJECT_ID(N'dbo.M_CONNECTION', N'U') IS NOT NULL
   OR OBJECT_ID(N'dbo.ORGANIZATION_MEMBERSHIP', N'U') IS NOT NULL
   OR COL_LENGTH(N'dbo.M_USER', N'connection_id') IS NOT NULL
    THROW 50091, N'009 は記録専用の baseline です。対象の表・列が既に存在するため中止します。', 1;

-- 2) 001〜008 が適用済みであること
IF OBJECT_ID(N'dbo.[user]', N'U') IS NULL
   OR OBJECT_ID(N'dbo.T_NOTIFICATION_HISTORY', N'U') IS NULL
   OR OBJECT_ID(N'dbo.T_ONE_ON_ONE_SCHEDULE', N'U') IS NULL
   OR OBJECT_ID(N'dbo.CK_BATCH_LOG_STATUS', N'C') IS NULL
    THROW 50092, N'001〜008 が適用されていません。中止します。', 1;

-- 3) connection_id（NOT NULL・DEFAULTなし）を追加する表が空であること
IF EXISTS (SELECT 1 FROM dbo.M_USER)
   OR EXISTS (SELECT 1 FROM dbo.M_CONSENT)
   OR EXISTS (SELECT 1 FROM dbo.M_ORG_RELATION)
   OR EXISTS (SELECT 1 FROM dbo.M_TARGET_CHANNEL)
   OR EXISTS (SELECT 1 FROM dbo.T_CANDIDATE)
   OR EXISTS (SELECT 1 FROM dbo.T_CANDIDATE_COUNTERPART)
   OR EXISTS (SELECT 1 FROM dbo.T_CANDIDATE_REACTION)
   OR EXISTS (SELECT 1 FROM dbo.T_CANDIDATE_COMMENT)
   OR EXISTS (SELECT 1 FROM dbo.T_BATCH_LOG)
   OR EXISTS (SELECT 1 FROM dbo.T_NOTIFICATION_HISTORY)
   OR EXISTS (SELECT 1 FROM dbo.T_ONE_ON_ONE_SCHEDULE)
    THROW 50093, N'connection_id を追加する表にデータがあります。本ファイルは空の新規環境専用です。', 1;

-- ----------------------------------------------------------------------------
-- 1. M_ORGANIZATION
--    実DBの自動名：PK__M_ORGANI__C0B2F432200B2525 / CK__M_ORGANIZ__statu__7B264821
--    DF__M_ORGANIZ__statu__7A3223E8 / DF__M_ORGANIZ__creat__7C1A6C5A / DF__M_ORGANIZ__updat__7D0E9093
-- ----------------------------------------------------------------------------
CREATE TABLE dbo.M_ORGANIZATION (
    organization_id NVARCHAR(50)  NOT NULL PRIMARY KEY CLUSTERED,
    name            NVARCHAR(200) NOT NULL,
    status          NVARCHAR(20)  NOT NULL DEFAULT 'active' CHECK (status IN ('suspended', 'active')),
    created_at      DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    updated_at      DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
);

-- ----------------------------------------------------------------------------
-- 2. M_CONNECTION
--    実DBの自動名：PK__M_CONNEC__E4AA4DD084389F41 / CK__M_CONNECT__statu__01D345B0
--    DF__M_CONNECT__statu__00DF2177 / DF__M_CONNECT__creat__02C769E9 / DF__M_CONNECT__updat__03BB8E22
-- ----------------------------------------------------------------------------
CREATE TABLE dbo.M_CONNECTION (
    connection_id      NVARCHAR(50)  NOT NULL PRIMARY KEY CLUSTERED,
    organization_id    NVARCHAR(50)  NOT NULL,
    provider           NVARCHAR(50)  NOT NULL,
    external_tenant_id NVARCHAR(100) NOT NULL,
    status             NVARCHAR(20)  NOT NULL DEFAULT 'active' CHECK (status IN ('suspended', 'active')),
    created_at         DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    updated_at         DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_CONNECTION_PROVIDER_TENANT UNIQUE NONCLUSTERED (provider, external_tenant_id),
    CONSTRAINT FK_CONNECTION_ORGANIZATION FOREIGN KEY (organization_id)
        REFERENCES dbo.M_ORGANIZATION (organization_id)
);

-- ----------------------------------------------------------------------------
-- 3. ORGANIZATION_MEMBERSHIP（010 で Connection 単位に変更する前の状態）
--    実DBの自動名：PK__ORGANIZA__88536D336B77D7F0
--    DF__ORGANIZATI__role__078C1F06 / DF__ORGANIZAT__creat__0880433F
-- ----------------------------------------------------------------------------
CREATE TABLE dbo.ORGANIZATION_MEMBERSHIP (
    organization_id   NVARCHAR(50)  NOT NULL,
    nicecatch_user_id NVARCHAR(255) NOT NULL,
    role              NVARCHAR(20)  NOT NULL DEFAULT 'member',
    created_at        DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    PRIMARY KEY CLUSTERED (organization_id, nicecatch_user_id),
    CONSTRAINT FK_MEMBERSHIP_ORGANIZATION FOREIGN KEY (organization_id)
        REFERENCES dbo.M_ORGANIZATION (organization_id),
    CONSTRAINT FK_MEMBERSHIP_USER FOREIGN KEY (nicecatch_user_id)
        REFERENCES dbo.[user] (id)
);

-- ----------------------------------------------------------------------------
-- 4. connection_id 列の追加（実DB：全表 NVARCHAR(50) NOT NULL、DEFAULTなし）
-- ----------------------------------------------------------------------------
ALTER TABLE dbo.M_USER                  ADD connection_id NVARCHAR(50) NOT NULL;
ALTER TABLE dbo.M_CONSENT               ADD connection_id NVARCHAR(50) NOT NULL;
ALTER TABLE dbo.M_ORG_RELATION          ADD connection_id NVARCHAR(50) NOT NULL;
ALTER TABLE dbo.M_TARGET_CHANNEL        ADD connection_id NVARCHAR(50) NOT NULL;
ALTER TABLE dbo.T_CANDIDATE             ADD connection_id NVARCHAR(50) NOT NULL;
ALTER TABLE dbo.T_CANDIDATE_COUNTERPART ADD connection_id NVARCHAR(50) NOT NULL;
ALTER TABLE dbo.T_CANDIDATE_REACTION    ADD connection_id NVARCHAR(50) NOT NULL;
ALTER TABLE dbo.T_CANDIDATE_COMMENT     ADD connection_id NVARCHAR(50) NOT NULL;
ALTER TABLE dbo.T_BATCH_LOG             ADD connection_id NVARCHAR(50) NOT NULL;
ALTER TABLE dbo.T_NOTIFICATION_HISTORY  ADD connection_id NVARCHAR(50) NOT NULL;
ALTER TABLE dbo.T_ONE_ON_ONE_SCHEDULE   ADD connection_id NVARCHAR(50) NOT NULL;

-- ----------------------------------------------------------------------------
-- 5. 単一列キーを参照している既存FKの削除（001/004/006 で明示命名されたもの）
-- ----------------------------------------------------------------------------
ALTER TABLE dbo.M_ORG_RELATION          DROP CONSTRAINT FK_ORG_MANAGER;
ALTER TABLE dbo.M_ORG_RELATION          DROP CONSTRAINT FK_ORG_MEMBER;
ALTER TABLE dbo.M_CONSENT               DROP CONSTRAINT FK_CONSENT_USER;
ALTER TABLE dbo.T_CANDIDATE             DROP CONSTRAINT FK_CANDIDATE_ACTOR;
ALTER TABLE dbo.T_CANDIDATE             DROP CONSTRAINT FK_CANDIDATE_TARGET;
ALTER TABLE dbo.T_CANDIDATE_COUNTERPART DROP CONSTRAINT FK_COUNTERPART_USER;
ALTER TABLE dbo.T_CANDIDATE_REACTION    DROP CONSTRAINT FK_REACTION_USER;
ALTER TABLE dbo.T_CANDIDATE_COMMENT     DROP CONSTRAINT FK_COMMENT_USER;
ALTER TABLE dbo.T_NOTIFICATION_HISTORY  DROP CONSTRAINT FK_NOTIFICATION_HISTORY_RECIPIENT;
ALTER TABLE dbo.T_ONE_ON_ONE_SCHEDULE   DROP CONSTRAINT FK_ONE_ON_ONE_SCHEDULE_MANAGER;

IF EXISTS (SELECT 1 FROM sys.foreign_keys
           WHERE referenced_object_id IN (OBJECT_ID(N'dbo.M_USER'), OBJECT_ID(N'dbo.M_TARGET_CHANNEL')))
    THROW 50094, N'M_USER / M_TARGET_CHANNEL を参照する想定外のFKが残っています。中止します。', 1;

-- ----------------------------------------------------------------------------
-- 6. M_USER / M_TARGET_CHANNEL の既存PK（001 で自動命名）を削除（名前はカタログから取得）
-- ----------------------------------------------------------------------------
SET @pkName = NULL;
SELECT @pkName = name FROM sys.key_constraints
 WHERE parent_object_id = OBJECT_ID(N'dbo.M_USER') AND type = 'PK';
IF @pkName IS NULL
    THROW 50095, N'M_USER の既存PKが見つかりません。中止します。', 1;
SET @sql = N'ALTER TABLE dbo.M_USER DROP CONSTRAINT ' + QUOTENAME(@pkName) + N';';
EXEC sp_executesql @sql;

SET @pkName = NULL;
SELECT @pkName = name FROM sys.key_constraints
 WHERE parent_object_id = OBJECT_ID(N'dbo.M_TARGET_CHANNEL') AND type = 'PK';
IF @pkName IS NULL
    THROW 50096, N'M_TARGET_CHANNEL の既存PKが見つかりません。中止します。', 1;
SET @sql = N'ALTER TABLE dbo.M_TARGET_CHANNEL DROP CONSTRAINT ' + QUOTENAME(@pkName) + N';';
EXEC sp_executesql @sql;

-- ----------------------------------------------------------------------------
-- 7. 新PK・複合FK（追加した列を参照するため、名前解決の問題を避けて動的SQLで実行）
-- ----------------------------------------------------------------------------
EXEC sp_executesql N'
ALTER TABLE dbo.M_USER
    ADD CONSTRAINT PK_M_USER PRIMARY KEY CLUSTERED (connection_id, user_id);
ALTER TABLE dbo.M_TARGET_CHANNEL
    ADD CONSTRAINT PK_M_TARGET_CHANNEL PRIMARY KEY CLUSTERED (connection_id, team_id, channel_id);

ALTER TABLE dbo.M_ORG_RELATION ADD CONSTRAINT FK_ORG_MANAGER
    FOREIGN KEY (connection_id, manager_user_id) REFERENCES dbo.M_USER (connection_id, user_id);
ALTER TABLE dbo.M_ORG_RELATION ADD CONSTRAINT FK_ORG_MEMBER
    FOREIGN KEY (connection_id, member_user_id) REFERENCES dbo.M_USER (connection_id, user_id);
ALTER TABLE dbo.M_CONSENT ADD CONSTRAINT FK_CONSENT_USER
    FOREIGN KEY (connection_id, user_id) REFERENCES dbo.M_USER (connection_id, user_id);
ALTER TABLE dbo.T_CANDIDATE ADD CONSTRAINT FK_CANDIDATE_ACTOR
    FOREIGN KEY (connection_id, actor_user_id) REFERENCES dbo.M_USER (connection_id, user_id);
ALTER TABLE dbo.T_CANDIDATE ADD CONSTRAINT FK_CANDIDATE_TARGET
    FOREIGN KEY (connection_id, team_id, channel_id)
    REFERENCES dbo.M_TARGET_CHANNEL (connection_id, team_id, channel_id);
ALTER TABLE dbo.T_CANDIDATE_COUNTERPART ADD CONSTRAINT FK_COUNTERPART_USER
    FOREIGN KEY (connection_id, user_id) REFERENCES dbo.M_USER (connection_id, user_id);
ALTER TABLE dbo.T_CANDIDATE_REACTION ADD CONSTRAINT FK_REACTION_USER
    FOREIGN KEY (connection_id, reactor_user_id) REFERENCES dbo.M_USER (connection_id, user_id);
ALTER TABLE dbo.T_CANDIDATE_COMMENT ADD CONSTRAINT FK_COMMENT_USER
    FOREIGN KEY (connection_id, author_user_id) REFERENCES dbo.M_USER (connection_id, user_id);
ALTER TABLE dbo.T_NOTIFICATION_HISTORY ADD CONSTRAINT FK_NOTIFICATION_HISTORY_RECIPIENT
    FOREIGN KEY (connection_id, recipient_user_id) REFERENCES dbo.M_USER (connection_id, user_id);
ALTER TABLE dbo.T_ONE_ON_ONE_SCHEDULE ADD CONSTRAINT FK_ONE_ON_ONE_SCHEDULE_MANAGER
    FOREIGN KEY (connection_id, manager_user_id) REFERENCES dbo.M_USER (connection_id, user_id);

ALTER TABLE dbo.T_BATCH_LOG ADD CONSTRAINT FK_BATCH_LOG_CONNECTION
    FOREIGN KEY (connection_id) REFERENCES dbo.M_CONNECTION (connection_id);';

COMMIT TRANSACTION;
GO
