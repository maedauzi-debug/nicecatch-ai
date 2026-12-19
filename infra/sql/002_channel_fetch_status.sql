-- ============================================================================
-- NiceCatch AI - スキーマ追加 No.002
-- 対応：JOB-01取得期間仕様（人間判断により確定）
-- 対象：Azure SQL Database
--
-- 001_init_schema.sqlの後に実行すること（M_TARGET_CHANNELへの参照はないが、
-- 既存の連番運用に従う）。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- T_CHANNEL_FETCH_STATUS（チャネル別・JOB-01の最終成功取得日時）
-- ----------------------------------------------------------------------------
-- 【設計判断の記録】M_TARGET_CHANNEL(team_id, channel_id)への外部キーは採用しない。
-- 理由：runJob01はM_TARGET_CHANNEL.is_active=trueのチャネルのみを対象に巡回する
-- （findActiveChannels）ため、本テーブルの整合性判定にM_TARGET_CHANNEL側のFK制約を
-- 必要としない。チャネルがM_TARGET_CHANNELから削除された場合、本テーブルに孤立した
-- 行が残る可能性はあるが、JOB-01がその行を参照することはなく（対象チャネル一覧に
-- 含まれないため）、実害を生じない。T_CANDIDATEが同テーブルへのFKを持つのは
-- 候補データの参照整合性という別の目的のためであり、本テーブル（バッチの内部状態）
-- に同じ制約を課す必然性は確認できなかった。
CREATE TABLE T_CHANNEL_FETCH_STATUS (
    team_id                  NVARCHAR(100) NOT NULL,
    channel_id               NVARCHAR(200) NOT NULL,
    last_success_fetched_at  DATETIME2     NOT NULL,
    PRIMARY KEY (team_id, channel_id)
);
GO
