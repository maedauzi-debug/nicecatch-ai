-- ============================================================================
-- NiceCatch AI - スキーマ変更 No.010
-- ORGANIZATION_MEMBERSHIP を Connection 単位の Membership にする
-- 対応：Connection 単位の Membership 化
-- 対象：Azure SQL Database
-- 前提ファイル：001〜009
-- ============================================================================
-- 【変更内容】
--   1. M_CONNECTION に UNIQUE (organization_id, connection_id) を追加（複合FKの参照先）
--   2. ORGANIZATION_MEMBERSHIP に connection_id（NOT NULL）/ m_user_id（NULL可）を追加
--   3. PK を (organization_id, nicecatch_user_id) → (connection_id, nicecatch_user_id) に変更
--   4. FK (organization_id, connection_id) → M_CONNECTION、
--      FK (connection_id, m_user_id) → M_USER を追加
--   5. フィルター付きUNIQUE INDEX (connection_id, m_user_id) WHERE m_user_id IS NOT NULL を追加
--      （通常のUNIQUE制約はNULLを1件しか許さないため、フィルター付きインデックスにする）
--
-- 【変更しないもの】
--   表名、organization_id 列、role、created_at、
--   FK_MEMBERSHIP_ORGANIZATION、FK_MEMBERSHIP_USER（既存定義のまま。DROP／再作成しない）。
--   status・updated_at は追加しない（Membership 作成・同期方式の確定後、必要なら別Migration）。
--
-- 【前提】ORGANIZATION_MEMBERSHIP が0件であること。
--   connection_id を NOT NULL・DEFAULTなしで追加するため、空表でのみ成功する。
--   前提は下記で機械的に検証し、満たさなければ THROW で停止する（XACT_ABORT により全体ロールバック）。
--
-- 【既存PK名】自動命名（実DB：PK__ORGANIZA__88536D336B77D7F0）。
--   環境により異なるため、名前はカタログから取得する（008 と同じ方式）。
--
-- 【実行方法】sqlcmd の場合は -b -I を付けて実行する。
-- ============================================================================

-- フィルター付きインデックスの作成に必要なSETオプション
-- （QUOTED_IDENTIFIER / ANSI_NULLS は解析時に適用されるため、別バッチで先に設定する）
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;
SET XACT_ABORT ON;
GO

BEGIN TRANSACTION;

DECLARE @pkName SYSNAME, @sql NVARCHAR(MAX);

-- ----------------------------------------------------------------------------
-- 前提チェック
-- ----------------------------------------------------------------------------
-- 1) データが0件
IF EXISTS (SELECT 1 FROM dbo.ORGANIZATION_MEMBERSHIP)
    THROW 50101, N'ORGANIZATION_MEMBERSHIP が0件ではありません。中止します。', 1;

-- 2) 追加予定の列が未存在
IF COL_LENGTH(N'dbo.ORGANIZATION_MEMBERSHIP', N'connection_id') IS NOT NULL
   OR COL_LENGTH(N'dbo.ORGANIZATION_MEMBERSHIP', N'm_user_id') IS NOT NULL
    THROW 50102, N'connection_id または m_user_id が既に存在します。中止します。', 1;

-- 3) 追加予定の制約名・インデックス名が未使用
IF EXISTS (SELECT 1 FROM sys.objects
           WHERE name IN (N'PK_ORGANIZATION_MEMBERSHIP', N'FK_MEMBERSHIP_ORG_CONN',
                          N'FK_MEMBERSHIP_M_USER', N'UQ_CONNECTION_ORG_CONN', N'UQ_MEMBERSHIP_M_USER'))
   OR EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UQ_MEMBERSHIP_M_USER')
    THROW 50103, N'追加予定の制約名・インデックス名が既に使用されています。中止します。', 1;

-- 4) 維持する既存FKが存在する
IF OBJECT_ID(N'dbo.FK_MEMBERSHIP_ORGANIZATION', N'F') IS NULL
   OR OBJECT_ID(N'dbo.FK_MEMBERSHIP_USER', N'F') IS NULL
    THROW 50104, N'FK_MEMBERSHIP_ORGANIZATION または FK_MEMBERSHIP_USER がありません。中止します。', 1;

-- 5) 現在のPKが (organization_id, nicecatch_user_id)
SELECT @pkName = name FROM sys.key_constraints
 WHERE parent_object_id = OBJECT_ID(N'dbo.ORGANIZATION_MEMBERSHIP') AND type = 'PK';
IF @pkName IS NULL
   OR ISNULL((SELECT STRING_AGG(COL_NAME(ic.object_id, ic.column_id), N',')
                     WITHIN GROUP (ORDER BY ic.key_ordinal)
                FROM sys.key_constraints k
                JOIN sys.index_columns ic
                  ON ic.object_id = k.parent_object_id AND ic.index_id = k.unique_index_id
               WHERE k.parent_object_id = OBJECT_ID(N'dbo.ORGANIZATION_MEMBERSHIP') AND k.type = 'PK'), N'')
      <> N'organization_id,nicecatch_user_id'
    THROW 50105, N'ORGANIZATION_MEMBERSHIP の現在のPKが想定と異なります。中止します。', 1;

-- 6) FK参照先 M_USER のPKが (connection_id, user_id)
IF ISNULL((SELECT STRING_AGG(COL_NAME(ic.object_id, ic.column_id), N',')
                  WITHIN GROUP (ORDER BY ic.key_ordinal)
             FROM sys.key_constraints k
             JOIN sys.index_columns ic
               ON ic.object_id = k.parent_object_id AND ic.index_id = k.unique_index_id
            WHERE k.parent_object_id = OBJECT_ID(N'dbo.M_USER') AND k.type = 'PK'), N'')
   <> N'connection_id,user_id'
    THROW 50106, N'M_USER のPKが (connection_id, user_id) ではありません。中止します。', 1;

-- 7) FKで結ぶ列の型・長さ・照合順序が一致する（nvarchar の max_length はバイト数）
IF EXISTS (
    SELECT 1
      FROM (VALUES (N'dbo.M_USER',                  N'user_id',         200),
                   (N'dbo.M_USER',                  N'connection_id',   100),
                   (N'dbo.M_CONNECTION',            N'connection_id',   100),
                   (N'dbo.M_CONNECTION',            N'organization_id', 100),
                   (N'dbo.ORGANIZATION_MEMBERSHIP', N'organization_id', 100)) AS x(tbl, col, len)
      LEFT JOIN sys.columns c
        ON c.object_id = OBJECT_ID(x.tbl) AND c.name = x.col
     WHERE c.column_id IS NULL
        OR TYPE_NAME(c.user_type_id) <> N'nvarchar'
        OR c.max_length <> x.len
        OR c.is_nullable = 1
        OR c.collation_name <> CAST(DATABASEPROPERTYEX(DB_NAME(), 'Collation') AS NVARCHAR(128)))
    THROW 50107, N'FK対象列の型・長さ・NULL可否・照合順序が想定と異なります。中止します。', 1;

-- ----------------------------------------------------------------------------
-- 1. 複合FKの参照先となる一意性（connection_id がPKのため既存データは必ず満たす。
--    万一重複があれば本文が失敗し、全体がロールバックされる）
-- ----------------------------------------------------------------------------
ALTER TABLE dbo.M_CONNECTION
    ADD CONSTRAINT UQ_CONNECTION_ORG_CONN UNIQUE NONCLUSTERED (organization_id, connection_id);

-- ----------------------------------------------------------------------------
-- 2. 列の追加（COLLATE は指定せず DB既定値。参照先列と同じであることを前提7で検証済み）
-- ----------------------------------------------------------------------------
ALTER TABLE dbo.ORGANIZATION_MEMBERSHIP ADD
    connection_id NVARCHAR(50)  NOT NULL,
    m_user_id     NVARCHAR(100) NULL;

-- ----------------------------------------------------------------------------
-- 3. 既存PK（自動命名）の削除。既存FK 2本はこのPKに依存しないため影響を受けない
-- ----------------------------------------------------------------------------
SET @sql = N'ALTER TABLE dbo.ORGANIZATION_MEMBERSHIP DROP CONSTRAINT ' + QUOTENAME(@pkName) + N';';
EXEC sp_executesql @sql;

-- ----------------------------------------------------------------------------
-- 4〜6. 新PK・FK・フィルター付きUNIQUE INDEX
--       （追加した列を参照するため、名前解決の問題を避けて動的SQLで実行）
-- ----------------------------------------------------------------------------
EXEC sp_executesql N'
ALTER TABLE dbo.ORGANIZATION_MEMBERSHIP
    ADD CONSTRAINT PK_ORGANIZATION_MEMBERSHIP
        PRIMARY KEY CLUSTERED (connection_id, nicecatch_user_id);

ALTER TABLE dbo.ORGANIZATION_MEMBERSHIP
    ADD CONSTRAINT FK_MEMBERSHIP_ORG_CONN
        FOREIGN KEY (organization_id, connection_id)
        REFERENCES dbo.M_CONNECTION (organization_id, connection_id);

ALTER TABLE dbo.ORGANIZATION_MEMBERSHIP
    ADD CONSTRAINT FK_MEMBERSHIP_M_USER
        FOREIGN KEY (connection_id, m_user_id)
        REFERENCES dbo.M_USER (connection_id, user_id);

CREATE UNIQUE NONCLUSTERED INDEX UQ_MEMBERSHIP_M_USER
    ON dbo.ORGANIZATION_MEMBERSHIP (connection_id, m_user_id)
    WHERE m_user_id IS NOT NULL;';

COMMIT TRANSACTION;
GO

-- ----------------------------------------------------------------------------
-- 事後確認（READ ONLY。適用後に手動で実行する）
-- ----------------------------------------------------------------------------
-- SELECT c.name, TYPE_NAME(c.user_type_id) AS type, c.max_length, c.is_nullable
--   FROM sys.columns c WHERE c.object_id = OBJECT_ID(N'dbo.ORGANIZATION_MEMBERSHIP') ORDER BY c.column_id;
--   → 6列（organization_id, nicecatch_user_id, role, created_at, connection_id, m_user_id）
-- SELECT k.name, COL_NAME(ic.object_id, ic.column_id) AS col, ic.key_ordinal
--   FROM sys.key_constraints k JOIN sys.index_columns ic
--     ON ic.object_id = k.parent_object_id AND ic.index_id = k.unique_index_id
--  WHERE k.parent_object_id = OBJECT_ID(N'dbo.ORGANIZATION_MEMBERSHIP');
--   → PK_ORGANIZATION_MEMBERSHIP (connection_id, nicecatch_user_id)
-- SELECT name, is_disabled, is_not_trusted FROM sys.foreign_keys
--  WHERE parent_object_id = OBJECT_ID(N'dbo.ORGANIZATION_MEMBERSHIP');
--   → 4件、すべて is_disabled = 0 / is_not_trusted = 0
-- SELECT name, is_unique, has_filter, filter_definition FROM sys.indexes
--  WHERE object_id = OBJECT_ID(N'dbo.ORGANIZATION_MEMBERSHIP') AND name = N'UQ_MEMBERSHIP_M_USER';
--   → is_unique = 1 / has_filter = 1 / ([m_user_id] IS NOT NULL)
