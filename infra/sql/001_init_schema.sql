-- ============================================================================
-- NiceCatch AI - 初期スキーマ
-- 対応：基本設計書 6.2節
-- 対象：Azure SQL Database
--
-- 適用順序に依存関係があるため、このファイル内の順序を変更しないこと。
-- （マスタ系 → T_CANDIDATE → T_CANDIDATEに従属する子テーブル → ログ系）
-- ============================================================================

-- ----------------------------------------------------------------------------
-- M_USER（ユーザーマスタ）
-- ----------------------------------------------------------------------------
CREATE TABLE M_USER (
    user_id         NVARCHAR(100)   NOT NULL PRIMARY KEY,  -- Entra IDオブジェクトID
    display_name    NVARCHAR(200)   NOT NULL,
    is_guest        BIT             NOT NULL DEFAULT 0,     -- FR-107
    account_enabled BIT             NOT NULL DEFAULT 1,     -- FR-608の退職検知に使用
    synced_at       DATETIME2       NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ----------------------------------------------------------------------------
-- M_ORG_RELATION（組織上下関係）FR-108
-- ----------------------------------------------------------------------------
CREATE TABLE M_ORG_RELATION (
    relation_id     BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    manager_user_id NVARCHAR(100)   NOT NULL,
    member_user_id  NVARCHAR(100)   NOT NULL,
    source          NVARCHAR(20)    NOT NULL CHECK (source IN ('entra', 'csv')),
    valid_from      DATE            NOT NULL,
    valid_to        DATE            NULL,
    CONSTRAINT FK_ORG_MANAGER FOREIGN KEY (manager_user_id) REFERENCES M_USER(user_id),
    CONSTRAINT FK_ORG_MEMBER  FOREIGN KEY (member_user_id)  REFERENCES M_USER(user_id)
);
GO
CREATE INDEX IX_ORG_RELATION_MEMBER ON M_ORG_RELATION(member_user_id, valid_to);
CREATE INDEX IX_ORG_RELATION_MANAGER ON M_ORG_RELATION(manager_user_id, valid_to);
GO

-- ----------------------------------------------------------------------------
-- M_TARGET_CHANNEL（対象チャネル。FR-109の許可リストを兼ねる）
-- ----------------------------------------------------------------------------
CREATE TABLE M_TARGET_CHANNEL (
    team_id               NVARCHAR(100) NOT NULL,
    channel_id            NVARCHAR(200) NOT NULL,
    team_display_name     NVARCHAR(200) NOT NULL,
    channel_display_name  NVARCHAR(200) NOT NULL,
    registered_at         DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    is_active             BIT           NOT NULL DEFAULT 1,
    PRIMARY KEY (team_id, channel_id)
);
GO

-- ----------------------------------------------------------------------------
-- M_CONSENT（同意状況）
-- ----------------------------------------------------------------------------
CREATE TABLE M_CONSENT (
    user_id         NVARCHAR(100) NOT NULL PRIMARY KEY,
    consent_status  NVARCHAR(20)  NOT NULL CHECK (consent_status IN ('agreed', 'declined', 'pending')),
    consented_at    DATETIME2     NULL,
    CONSTRAINT FK_CONSENT_USER FOREIGN KEY (user_id) REFERENCES M_USER(user_id)
);
GO

-- ----------------------------------------------------------------------------
-- M_SYSTEM_PARAM（システムパラメータ）
-- ----------------------------------------------------------------------------
CREATE TABLE M_SYSTEM_PARAM (
    param_key   NVARCHAR(50)  NOT NULL PRIMARY KEY,
    param_value NVARCHAR(500) NOT NULL,
    updated_at  DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- 初期値投入。
-- 【カスタマイズ方針】ここに置くのは「導入先ごとに変わる」「運用しながら調整する」設定のみ。
-- 「ランキングを表示しない」「ネガティブ抽出をしない」といった設計思想に関わる制約は、
-- 設定ミス1つで製品が別物に変質しうるため、意図的にパラメータ化せずコードに埋め込んでいる。
INSERT INTO M_SYSTEM_PARAM (param_key, param_value) VALUES
    -- 本人確認期間（暦日）。要件定義書FR-606。試験導入での反応を見て調整する想定
    ('self_review_period_days', '3'),
    -- 本人確認期限の時刻（日本時間の時）。バッチは深夜に動くため、単純に生成時刻のN日後を
    -- 期限にすると本人の実質的な確認機会が減る。組織の終業時刻に合わせて調整する
    ('self_review_deadline_hour_jst', '18'),
    -- AI分析へ渡す1メッセージあたりの最大文字数。長大な貼り付けによるトークン超過・コスト増を防ぐ
    ('ai_max_source_text_length', '4000'),
    -- 1on1資料への最大掲載件数。要件定義書FR-506
    ('max_candidates_per_1on1', '5'),
    -- AI分析の並列度。Azure OpenAIのTPM/RPM上限に応じて調整。基本設計書9.2節
    ('ai_parallelism', '3'),
    -- 1回のバッチ実行でAI分析を行う最大件数。コスト暴走を防ぐ安全弁。基本設計書4.4節の試算上限
    ('ai_max_analysis_per_run', '150'),
    -- 画面に表示する信頼度の下限（high / medium / low）。初期はhighのみ表示しノイズを防ぐ。
    -- 運用が安定したらmediumに緩める想定。基本設計書5.5節
    ('display_min_confidence', 'high'),
    -- ポジティブ判定に使うリアクション種別（カンマ区切り）。PoC-02の実測結果で更新する。
    -- 要件定義書9.1節。現時点は公式スキーマで確認済みのlike/heartのみ
    ('positive_reaction_types', 'like,heart'),
    -- AIプロンプトに添える組織固有の文脈（任意）。社内特有の略称・用語をAIに伝えて
    -- 誤解を減らす。空でも動作する。基本設計書5.2節
    ('ai_organization_context', '');
GO

-- ----------------------------------------------------------------------------
-- T_CANDIDATE（候補）
-- ----------------------------------------------------------------------------
CREATE TABLE T_CANDIDATE (
    candidate_id           BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    team_id                NVARCHAR(100)  NOT NULL,
    channel_id             NVARCHAR(200)  NOT NULL,
    message_id             NVARCHAR(200)  NOT NULL,
    signal_type            NVARCHAR(20)   NOT NULL CHECK (signal_type IN ('reaction', 'mention')),
    actor_user_id          NVARCHAR(100)  NOT NULL,
    message_date           DATETIME2      NOT NULL,
    detected_at            DATETIME2      NOT NULL DEFAULT SYSUTCDATETIME(),
    action_detail          NVARCHAR(1000) NULL,       -- FR-306
    summary                NVARCHAR(2000) NULL,
    evidence_text          NVARCHAR(1000) NULL,
    categories             NVARCHAR(500)  NULL,       -- JSON配列文字列。値は統制語彙（@nicecatch/shared
                                                       -- のCONTRIBUTION_CATEGORIES）に限定するが、複数値を
                                                       -- 持つためDB側のCHECK制約では強制せず、
                                                       -- アプリケーション層（aiOutputValidator.ts）で検証する
    confidence             NVARCHAR(10)   NULL CHECK (confidence IN ('high', 'medium', 'low')),
    knowledge_candidate    BIT            NOT NULL DEFAULT 0,  -- FR-307（参考情報。精度目標なし）
    suggested_questions    NVARCHAR(1000) NULL,       -- 1on1で聞くとよい質問（JSON配列文字列）。基本設計書5.3節
    status                 NVARCHAR(30)   NOT NULL DEFAULT 'pending_self_review'
                            CHECK (status IN ('pending_self_review', 'hidden_by_self',
                                               'visible_to_manager', 'adopted', 'hidden_by_manager')),
    self_review_deadline   DATETIME2      NOT NULL,   -- 生成＋暦日3日（FR-606）
    self_use_flag          BIT            NOT NULL DEFAULT 0,  -- FR-602
    hide_reason_type       NVARCHAR(30)   NULL CHECK (hide_reason_type IN
                            ('誤検出', '対象外', '本人の非公開希望', 'その他')),
    hide_reason_note       NVARCHAR(500)  NULL,
    hidden_by              NVARCHAR(10)   NULL CHECK (hidden_by IN ('self', 'manager')),
    deleted_at             DATETIME2      NULL,       -- 論理削除日時

    CONSTRAINT FK_CANDIDATE_ACTOR  FOREIGN KEY (actor_user_id) REFERENCES M_USER(user_id),
    CONSTRAINT FK_CANDIDATE_TARGET FOREIGN KEY (team_id, channel_id)
        REFERENCES M_TARGET_CHANNEL(team_id, channel_id),
    -- 要件定義書FR-106：1メッセージから複数対象者の候補が生成されうるため複合キー
    CONSTRAINT UQ_CANDIDATE_IDEMPOTENCY UNIQUE (message_id, actor_user_id, signal_type)
);
GO
CREATE INDEX IX_CANDIDATE_ACTOR_STATUS ON T_CANDIDATE(actor_user_id, status, message_date DESC);
CREATE INDEX IX_CANDIDATE_STATUS_DEADLINE ON T_CANDIDATE(status, self_review_deadline);
CREATE INDEX IX_CANDIDATE_TEAM_CHANNEL ON T_CANDIDATE(team_id, channel_id);
GO

-- ----------------------------------------------------------------------------
-- T_CANDIDATE_COUNTERPART（相手：複数）
-- ----------------------------------------------------------------------------
CREATE TABLE T_CANDIDATE_COUNTERPART (
    counterpart_id  BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    candidate_id    BIGINT        NOT NULL,
    user_id         NVARCHAR(100) NOT NULL,
    CONSTRAINT FK_COUNTERPART_CANDIDATE FOREIGN KEY (candidate_id)
        REFERENCES T_CANDIDATE(candidate_id) ON DELETE CASCADE,
    CONSTRAINT FK_COUNTERPART_USER FOREIGN KEY (user_id) REFERENCES M_USER(user_id)
);
GO
CREATE INDEX IX_COUNTERPART_CANDIDATE ON T_CANDIDATE_COUNTERPART(candidate_id);
GO

-- ----------------------------------------------------------------------------
-- T_CANDIDATE_REACTION（リアクション）
-- ----------------------------------------------------------------------------
CREATE TABLE T_CANDIDATE_REACTION (
    reaction_id     BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    candidate_id    BIGINT        NOT NULL,
    reaction_type   NVARCHAR(50)  NOT NULL,   -- Graph APIの生値。9.1節「要検証」区分含む
    reactor_user_id NVARCHAR(100) NOT NULL,
    CONSTRAINT FK_REACTION_CANDIDATE FOREIGN KEY (candidate_id)
        REFERENCES T_CANDIDATE(candidate_id) ON DELETE CASCADE,
    CONSTRAINT FK_REACTION_USER FOREIGN KEY (reactor_user_id) REFERENCES M_USER(user_id)
);
GO
CREATE INDEX IX_REACTION_CANDIDATE ON T_CANDIDATE_REACTION(candidate_id);
GO

-- ----------------------------------------------------------------------------
-- T_CANDIDATE_COMMENT（コメント）
-- ----------------------------------------------------------------------------
CREATE TABLE T_CANDIDATE_COMMENT (
    comment_id      BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    candidate_id    BIGINT        NOT NULL,
    author_type     NVARCHAR(10)  NOT NULL CHECK (author_type IN ('self', 'manager')),
    author_user_id  NVARCHAR(100) NOT NULL,
    comment_text    NVARCHAR(1000) NOT NULL,
    created_at      DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_COMMENT_CANDIDATE FOREIGN KEY (candidate_id)
        REFERENCES T_CANDIDATE(candidate_id) ON DELETE CASCADE,
    CONSTRAINT FK_COMMENT_USER FOREIGN KEY (author_user_id) REFERENCES M_USER(user_id)
);
GO
CREATE INDEX IX_COMMENT_CANDIDATE ON T_CANDIDATE_COMMENT(candidate_id);
GO

-- ----------------------------------------------------------------------------
-- T_AUDIT_LOG（監査ログ）※一覧表示は対象外。詳細表示・更新系操作のみ記録
-- ----------------------------------------------------------------------------
CREATE TABLE T_AUDIT_LOG (
    log_id           BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    operated_at      DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
    operator_user_id NVARCHAR(100) NOT NULL,
    operation_type   NVARCHAR(30)  NOT NULL CHECK (operation_type IN
                      ('view_detail', 'adopt', 'hide', 'delete', 'export')),
    candidate_id     BIGINT        NULL,
    CONSTRAINT FK_AUDIT_CANDIDATE FOREIGN KEY (candidate_id) REFERENCES T_CANDIDATE(candidate_id)
);
GO
CREATE INDEX IX_AUDIT_OPERATED_AT ON T_AUDIT_LOG(operated_at);
GO

-- ----------------------------------------------------------------------------
-- T_BATCH_LOG（バッチ実行・通知送信ログ）
-- ----------------------------------------------------------------------------
CREATE TABLE T_BATCH_LOG (
    log_id        BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    job_name      NVARCHAR(30)   NOT NULL,   -- JOB-00〜08、またはNT-01/NT-02
    started_at    DATETIME2      NOT NULL,
    finished_at   DATETIME2      NULL,
    status        NVARCHAR(20)   NOT NULL CHECK (status IN ('success', 'failed', 'partial')),
    target_user_id NVARCHAR(100) NULL,       -- 通知ログの場合の送信先
    error_message NVARCHAR(1000) NULL
);
GO
CREATE INDEX IX_BATCH_LOG_JOB_STARTED ON T_BATCH_LOG(job_name, started_at DESC);
GO
