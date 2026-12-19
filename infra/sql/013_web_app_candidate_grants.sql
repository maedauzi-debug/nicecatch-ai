-- ============================================================================
-- NiceCatch AI - スキーマ変更 No.013
-- 対応：項目1（Web AppのDB権限不足の解消）
-- 対象：Azure SQL Database
--
-- 011・012 の後に実行すること。
--
-- 【このファイルが行うこと】Web App（Managed Identity）のDBユーザーへ、列単位の
-- UPDATE権限2列ぶんと、コメントテーブルへのSELECT/INSERTを追加するだけ。
-- 既存データのUPDATE・DELETEは一切含めない。テーブルの構造も変更しない。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- (1) T_CANDIDATE の列単位UPDATE
-- ----------------------------------------------------------------------------
-- 【なぜ必要か】実測で、web-nicecatch-dev は T_CANDIDATE に対して
-- SELECT（テーブル単位）と、status・hide_reason_type・hide_reason_note・hidden_by の
-- 列単位UPDATEしか持っていなかった。そのため次の必須要件が実機で失敗する。
--   FR-602（振り返りフラグ）        … self_use_flag のUPDATEが必要
--   FR-604（本人削除申請）          … deleted_at・deleted_reason のUPDATEが必要
--
-- 【最小権限】テーブル単位のUPDATEは付与しない。DELETE権限も付与しない
-- （物理削除はJOB-08＝func-nicecatch-dev の責務であり、Web Appは論理削除までしか
-- 行わない）。ロール（db_datawriter等）にも追加しない。
--
-- 【deleted_atをNULLへ戻せることへの対処】列単位UPDATEを付与すると、DB権限だけでは
-- 「deleted_atをNULLへ戻す」操作を防げない。これはアプリケーション側で担保する：
-- deleted_atを書き込むのは削除申請の単一メソッドだけで、そのWHEREに
-- `deleted_at IS NULL` を含める（＝既に論理削除済みの行は更新できない）。
-- さらに「deleted_atにnullを代入するコードがWeb側に存在しないこと」を
-- 静的検査のテスト（packages/web/test/deletedAtNoRevive.test.ts）で固定する。
-- ----------------------------------------------------------------------------
GRANT UPDATE ON T_CANDIDATE (deleted_at, deleted_reason, self_use_flag) TO [web-nicecatch-dev];
GO

-- ----------------------------------------------------------------------------
-- (2) T_CANDIDATE_COMMENT のSELECT・INSERT
-- ----------------------------------------------------------------------------
-- 【なぜ必要か】実測で、web-nicecatch-dev は T_CANDIDATE_COMMENT に
-- 権限を1件も持っていなかった。そのため FR-603（本人コメント）・FR-403（管理者
-- コメント。いずれも優先度「必須」）が実機で失敗する。
--
-- 【最小権限】UPDATE・DELETEは付与しない。コメントの編集・削除はV1の要件に無く、
-- 追記のみで足りるため（基本設計書6.2節のT_CANDIDATE_COMMENTも追記型）。
-- 候補の物理削除に伴うコメント削除は、FK_COMMENT_CANDIDATE（ON DELETE CASCADE）が
-- DB側で行うため、Web AppのDELETE権限は不要である。
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT ON T_CANDIDATE_COMMENT TO [web-nicecatch-dev];
GO

-- ----------------------------------------------------------------------------
-- ロールバック（参考。このファイルでは実行しない）
-- ----------------------------------------------------------------------------
--   REVOKE UPDATE ON T_CANDIDATE (deleted_at, deleted_reason, self_use_flag) FROM [web-nicecatch-dev];
--   REVOKE SELECT, INSERT ON T_CANDIDATE_COMMENT FROM [web-nicecatch-dev];
-- 権限を外すだけでデータは変化しない。ただし外すと FR-602・FR-603・FR-403・FR-604 が
-- 実機で失敗する状態に戻る。
-- ----------------------------------------------------------------------------
