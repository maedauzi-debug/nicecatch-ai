-- 007_better_auth_tables.sql
-- Better Auth標準テーブル
--
-- 【スキーマの根拠】node_modules/@better-auth/core/dist/db/get-tables.mjs（Better Auth
-- 1.7.1の実装コード）から確認した、標準テーブル定義（user・session・account・
-- verification）をそのまま反映する。加えて、packages/web/lib/auth.tsの
-- user.additionalFields.entraObjectId を user テーブルへ追加する。
--
-- 【命名方針】既存のNiceCatch業務テーブル（M_USER・T_CANDIDATE等、M/T/W接頭辞規約）
-- とは意図的に分離し、Better Auth標準のテーブル名（user・session・account・
-- verification）をそのまま使う。認証基盤専用のスキーマとして扱い、独自の命名規則へ
-- 変換する追加のマッピング作業・不具合リスクを避けるため。
--
-- 【文字列長】Better Authの型定義には長さの指定がないため、Entra IDのoid（UUID、
-- 36文字）・OAuthトークン（可変長、数百〜数千文字になりうる）を考慮し、
-- id/userId等の識別子系はNVARCHAR(255)、トークン系はNVARCHAR(MAX)とする。

CREATE TABLE [user] (
    id              NVARCHAR(255)   NOT NULL PRIMARY KEY,
    name            NVARCHAR(255)   NOT NULL,
    email           NVARCHAR(255)   NOT NULL,
    emailVerified   BIT             NOT NULL DEFAULT 0,
    image           NVARCHAR(1000)  NULL,
    entraObjectId   NVARCHAR(255)   NULL,
    createdAt       DATETIME2       NOT NULL,
    updatedAt       DATETIME2       NOT NULL,
    CONSTRAINT UQ_user_email UNIQUE (email)
);

CREATE TABLE [session] (
    id              NVARCHAR(255)   NOT NULL PRIMARY KEY,
    expiresAt       DATETIME2       NOT NULL,
    token           NVARCHAR(500)   NOT NULL,
    createdAt       DATETIME2       NOT NULL,
    updatedAt       DATETIME2       NOT NULL,
    ipAddress       NVARCHAR(255)   NULL,
    userAgent       NVARCHAR(1000)  NULL,
    userId          NVARCHAR(255)   NOT NULL,
    CONSTRAINT UQ_session_token UNIQUE (token),
    CONSTRAINT FK_session_user FOREIGN KEY (userId) REFERENCES [user](id) ON DELETE CASCADE
);
CREATE INDEX IX_session_userId ON [session](userId);

CREATE TABLE [account] (
    id                      NVARCHAR(255)   NOT NULL PRIMARY KEY,
    issuer                  NVARCHAR(255)   NOT NULL,
    accountId               NVARCHAR(255)   NOT NULL,
    providerId              NVARCHAR(255)   NOT NULL,
    userId                  NVARCHAR(255)   NOT NULL,
    accessToken             NVARCHAR(MAX)   NULL,
    refreshToken            NVARCHAR(MAX)   NULL,
    idToken                 NVARCHAR(MAX)   NULL,
    accessTokenExpiresAt    DATETIME2       NULL,
    refreshTokenExpiresAt   DATETIME2       NULL,
    scope                   NVARCHAR(1000)  NULL,
    password                NVARCHAR(500)   NULL,
    createdAt               DATETIME2       NOT NULL,
    updatedAt               DATETIME2       NOT NULL,
    CONSTRAINT UQ_account_issuer_accountId UNIQUE (issuer, accountId),
    CONSTRAINT FK_account_user FOREIGN KEY (userId) REFERENCES [user](id) ON DELETE CASCADE
);
CREATE INDEX IX_account_userId ON [account](userId);

CREATE TABLE [verification] (
    id              NVARCHAR(255)   NOT NULL PRIMARY KEY,
    identifier      NVARCHAR(255)   NOT NULL,
    value           NVARCHAR(MAX)   NOT NULL,
    expiresAt       DATETIME2       NOT NULL,
    createdAt       DATETIME2       NOT NULL,
    updatedAt       DATETIME2       NOT NULL
);
CREATE INDEX IX_verification_identifier ON [verification](identifier);
