-- ============================================================================
-- NiceCatch AI - スキーマ変更 No.012
-- 対応：項目1（deleted_reasonの許可値を限定する）
-- 対象：Azure SQL Database
--
-- 011_candidate_parent_message_and_deleted_reason.sql の後に実行すること。
--
-- 【このファイルが追加するもの】T_CANDIDATE.deleted_reason へのCHECK制約のみ。
-- 既存データのUPDATE・DELETEは一切含めない。列の追加・変更も行わない。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- CK_CANDIDATE_DELETED_REASON
-- ----------------------------------------------------------------------------
-- 【なぜ必要か】JOB-08の保持期間は deleted_reason の値で分岐する
-- （'self_request' = 暦日7日 / 'terminated_user' = 30日 / NULL = 既存仕様）。
-- 想定外の値が入ると、どの分岐にも一致せず「論理削除済みなのに物理削除されない行」が
-- 静かに残る。既存の status・hidden_by・hide_reason_type と同じ防御水準を、
-- DB層でも確保する。
--
-- 【許可値】NULL / 'terminated_user' / 'self_request' の3種のみ。
-- NULLを明示的に許可するのは、既存行（全10行がNULL）と、JOB-07が理由を設定する前に
-- 作成された行を、制約違反にしないため。NULL許可列のCHECKはNULLでUNKNOWN評価となり
-- 通過するが、意図を読み取れるように条件へ明示的に書いておく。
--
-- 【既存データへの影響】なし。適用前の実測で、T_CANDIDATE 10行すべてが
-- deleted_reason IS NULL であることを確認済み（2026-10-08）。
-- WITH CHECK で作成し、既存行も検証対象とする（is_not_trusted = 0 になる）。
--
-- 【冪等性】sys.check_constraints に同名の制約が無い場合のみ作成する。
-- ----------------------------------------------------------------------------
IF NOT EXISTS (
    SELECT 1
    FROM sys.check_constraints cc
    JOIN sys.tables t ON cc.parent_object_id = t.object_id
    WHERE t.name = 'T_CANDIDATE' AND cc.name = 'CK_CANDIDATE_DELETED_REASON'
)
BEGIN
    ALTER TABLE T_CANDIDATE WITH CHECK
        ADD CONSTRAINT CK_CANDIDATE_DELETED_REASON
        CHECK (deleted_reason IS NULL OR deleted_reason IN (N'terminated_user', N'self_request'));
END
GO

-- ----------------------------------------------------------------------------
-- ロールバック（参考。このファイルでは実行しない）
-- ----------------------------------------------------------------------------
--   ALTER TABLE T_CANDIDATE DROP CONSTRAINT CK_CANDIDATE_DELETED_REASON;
-- 制約を外すだけでデータは変化しない。
-- ----------------------------------------------------------------------------
