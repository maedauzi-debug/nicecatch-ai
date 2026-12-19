-- ============================================================================
-- NiceCatch AI - スキーマ変更 No.006
-- 対応：人間判断により確定（通知方式ACS Emailの重複送信抑止）
-- 対象：Azure SQL Database
--
-- 001_init_schema.sql・002_channel_fetch_status.sql・
-- 003_candidate_idempotency_channel.sql・004_one_on_one_schedule.sql・
-- 005_user_mail.sqlの後に実行すること。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- T_NOTIFICATION_HISTORY（通知送信履歴：重複送信抑止のための状態管理）
-- ----------------------------------------------------------------------------
-- 【設計判断の記録】人間判断により、JOB-04/JOB-06の通知送信を
-- 対象に、同一通知種別・同一受信者・同一業務日について、何度も送信しない
-- ための送信履歴テーブルを新設する。
--
-- 【既存T_BATCH_LOGとの関係】001_init_schema.sqlに既存の「T_BATCH_LOG
-- （バッチ実行・通知送信ログ）」が存在するが、これはJOB/通知の実行結果を
-- 記録する追記型のログテーブルであり、「同一業務日の重複送信を一意制約で
-- 未然に防ぐ」という本テーブルの目的（状態管理）とは異なる。T_BATCH_LOGの
-- statusカラムの型・CHECK制約パターン、主キー方式（IDENTITY代理キー）は
-- 本テーブルでも踏襲する。
--
-- 【重要：保証レベルについて】notification_type + recipient_user_id +
-- business_dateへのUNIQUE制約は、「送信APIを呼ぶ前に履歴が既に存在するかを
-- 確認する」という運用（アプリケーション側の実装）と組み合わせて重複送信を
-- 抑止するものであり、Exactly Once配信を保証するものではない。送信APIの
-- 呼び出しとこのテーブルへの記録は別トランザクションであるため、
-- 「送信は成功したが記録に失敗した」「記録はあるが実際には送信されて
-- いない」という状態が理論上発生しうる。保証レベルはAt-least-once
-- （最低1回は届くが、まれに重複しうる）を前提とした設計である。
--
-- 【statusの意味について】"SENT"は「ACS Email送信APIへの送信要求が完了した
-- こと」を意味し、「受信者のメールボックスへの到達」を意味しない
-- （ACS Email送信APIの応答と実際のメール到達は別物であるため）。
--
-- 【notification_typeにCHECK制約を設けない理由】既存のsource（entra/csv）・
-- signal_type（reaction/mention）等はCHECK制約付きの列挙型として実装されて
-- いるが、通知種別は将来的にJOB-04・JOB-06以外にも追加される可能性がある
-- ため、値の追加のたびに本テーブルへのmigrationを要するCHECK制約は設けない。
-- 現時点で想定する値はJOB04_DAILY_NOTIFICATION・JOB06_MANAGER_DIGESTの2つ
-- だが、これはアプリケーション側の実装規約として扱う。
--
-- 【recipient_user_idへの外部キーについて】既存のFK_CANDIDATE_ACTOR等と
-- 同様、M_USER.user_idへの参照整合性を持たせる。JOB-07は論理削除（deleted_at
-- 相当）でありM_USER自体を物理削除する処理はプロジェクト内に存在しないため、
-- 既存の削除処理と矛盾しない。
-- ----------------------------------------------------------------------------
CREATE TABLE T_NOTIFICATION_HISTORY (
    history_id        BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    notification_type NVARCHAR(50)   NOT NULL,
    recipient_user_id NVARCHAR(100)  NOT NULL,
    business_date      DATE          NOT NULL,
    status             NVARCHAR(20)  NOT NULL CHECK (status IN ('SENT', 'FAILED')),
    sent_at            DATETIME2     NOT NULL,
    created_at         DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    updated_at         DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_NOTIFICATION_HISTORY_RECIPIENT FOREIGN KEY (recipient_user_id)
        REFERENCES M_USER(user_id),
    CONSTRAINT UQ_NOTIFICATION_HISTORY UNIQUE (notification_type, recipient_user_id, business_date)
);
GO
