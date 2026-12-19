-- ============================================================================
-- NiceCatch AI - スキーマ変更 No.003
-- 対応：人間判断により確定
-- 対象：Azure SQL Database
--
-- 001_init_schema.sql・002_channel_fetch_status.sqlの後に実行すること。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- T_CANDIDATE.UQ_CANDIDATE_IDEMPOTENCY の対象列変更
-- ----------------------------------------------------------------------------
-- 【設計判断の記録】Microsoft Graph公式ドキュメント
-- （https://learn.microsoft.com/en-us/graph/teams-messaging-overview）に
-- 「The ID is unique only within a specific scope, such as a chat or channel.
-- Different messages across chats and channels might have the same ID.」と
-- 明記されている通り、chatMessage.id（message_id）はチャネル単位でのみ一意であり、
-- 異なるチャネル間では同じIDが発生しうる。
--
-- 従来の制約 (message_id, actor_user_id, signal_type) は、この事実を反映しておらず、
-- 同一Team内の別Channelでmessage_idが偶然一致した場合、誤って同一候補として
-- 扱われるリスクがあった（本来は別々の投稿であるべきものが、片方の登録時に
-- 「既存」と誤判定され、握りつぶされる）。
--
-- channel_idを含めることで、Graph公式仕様が示す一意性の境界と正確に一致させる。
-- team_idは含めない：channel_idはT_CANDIDATE.FK_CANDIDATE_TARGET経由で
-- (team_id, channel_id)の複合キーとしてM_TARGET_CHANNELと整合しており、
-- channel_id単体で既にteam文脈を一意に含意するため、team_idの追加は冗長。
--
-- 【この変更の性質】制約を「緩める」方向の変更（3項目→4項目への拡張）。
-- 旧制約下で一意だった組み合わせは、新制約下でも当然一意であるため、
-- 既存データとの後方互換性は保証される。
-- ----------------------------------------------------------------------------

-- 【Transaction化の設計判断】人間判断により、DROPとADDを単一トランザクションで
-- 保護する。SET XACT_ABORT ONを使用する理由：Microsoft公式ドキュメント
-- （https://learn.microsoft.com/en-us/sql/t-sql/statements/set-xact-abort-transact-sql）
-- に「When SET XACT_ABORT is ON, if a Transact-SQL statement raises a run-time error,
-- the entire transaction is terminated and rolled back.」と明記されている通り、
-- ADD CONSTRAINTが実行時エラーを起こした場合、トランザクション全体が自動的に
-- ロールバックされることが公式仕様として保証される。デフォルト（OFF）のままでは、
-- 一部のエラーでエラーを起こした文だけがロールバックされトランザクションが開いたまま
-- 継続してしまう可能性があるため、明示的にONへ切り替える。
-- TRY/CATCHは使用しない：SET XACT_ABORT ON単体で「ADD失敗時に旧制約が維持される」
-- という要求を確実に満たせるため、CATCH内でのROLLBACKタイミング管理という
-- 追加の複雑性を持ち込む必要がない。
SET XACT_ABORT ON;
GO

BEGIN TRANSACTION;

ALTER TABLE T_CANDIDATE DROP CONSTRAINT UQ_CANDIDATE_IDEMPOTENCY;

ALTER TABLE T_CANDIDATE
    ADD CONSTRAINT UQ_CANDIDATE_IDEMPOTENCY
        UNIQUE (channel_id, message_id, actor_user_id, signal_type);

COMMIT TRANSACTION;
GO
