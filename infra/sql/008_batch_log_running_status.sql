-- 008_batch_log_running_status.sql
-- T_BATCH_LOG.statusへ'running'を追加
--
-- 【背景】基本設計書4.3節「JOB-00：失敗時の後続＝後続を中止（マスタが古いまま
-- 処理すると権限誤りが発生するため）」を実現するため、JOB-00の実行状態を
-- T_BATCH_LOGへ永続化し、JOB-01がその最新状態を確認してから実行するかを
-- 判定する方式（方式B）を採用する。
--
-- 方式Bは「開始時にrunning記録→正常終了時にsuccessへ更新→異常終了時に
-- failedへ更新」という状態遷移を必要とするが、既存のCHECK制約
-- （001_init_schema.sql）は'success'/'failed'/'partial'のみを許可しており、
-- 'running'を記録できない。本ファイルはこの制約へ'running'を追加するのみで、
-- 既存の3値の意味・既存データには一切影響しない。
--
-- 【安全性】既存のCHECK制約名は001_init_schema.sqlに明示されていない
-- （SQL Serverが自動生成した名前を持つ）ため、本ファイルでは制約名を
-- 推測・ハードコードせず、sys.check_constraintsから動的に取得して
-- DROP・再作成する。既存行のUPDATE/DELETEは一切行わない。
--
-- 前提：001_init_schema.sqlが適用済みであること。
-- ============================================================================

DECLARE @constraintName NVARCHAR(128);

SELECT @constraintName = cc.name
FROM sys.check_constraints cc
WHERE cc.parent_object_id = OBJECT_ID('T_BATCH_LOG')
  AND cc.definition LIKE '%status%'
  AND cc.definition LIKE '%success%';

IF @constraintName IS NOT NULL
BEGIN
    DECLARE @dropSql NVARCHAR(MAX) =
        N'ALTER TABLE T_BATCH_LOG DROP CONSTRAINT ' + QUOTENAME(@constraintName) + N';';
    EXEC sp_executesql @dropSql;
END
ELSE
BEGIN
    -- 想定した制約が見つからない場合は、既存スキーマが想定と異なる可能性があるため、
    -- 推測でDROPせずエラーとして停止する（安全側）。
    THROW 50000, 'T_BATCH_LOG.status のCHECK制約が見つかりませんでした。infra/sql/001_init_schema.sqlの適用状況を確認してください。', 1;
END

ALTER TABLE T_BATCH_LOG
    ADD CONSTRAINT CK_BATCH_LOG_STATUS
    CHECK (status IN ('success', 'failed', 'partial', 'running'));
GO
