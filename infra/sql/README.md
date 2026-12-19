# infra/sql/

Azure SQL Databaseのスキーマ定義（基本設計書 6.2節に対応）。

## 適用方法

`001_init_schema.sql`をAzure SQL Databaseに対して実行する（Azure Data Studio、
`sqlcmd`、またはAzure Portalのクエリエディターを使う）。

```bash
sqlcmd -S <サーバー名>.database.windows.net -d <DB名> -U <ユーザー名> -i 001_init_schema.sql
```

ファイル冒頭のコメントに記載の通り、テーブル間に外部キー依存があるため、
ファイル内の記述順序を変更しないこと（マスタ系 → T_CANDIDATE → 子テーブル → ログ系）。

## 現状

- スキーマ定義（DDL）のみ。マイグレーションツール（Flyway、Prisma Migrate等）は未導入。
- `packages/functions`のrepository層（DB接続コード）はまだ実装していないため、
  このスキーマに対する実際の読み書きコードはまだ存在しない。

## 未着手

- スキーマ変更を追跡するマイグレーション管理の仕組み（`002_*.sql`のような連番運用にするか、
  マイグレーションツールを導入するかは、本開発フェーズで決定する）
- 検証用データ投入スクリプト（PoC計画書5.2節の合成データパターンをこのスキーマに投入する
  シードスクリプト）

## Managed Identityによるアクセス設定（JOB-01）

`manual_setup_managed_identity.sql`は、Function AppのManaged Identityに
`T_CHANNEL_FETCH_STATUS`への最小権限（SELECT/INSERT/UPDATE）を付与するための、
一回限りの手動実行用T-SQLである。DDLファイル（`00N_*.sql`）とは別に管理し、
自動デプロイパイプラインには含めない。前提条件・実行手順はファイル冒頭のコメントを参照。
このファイルはこのプロジェクトの現時点では未実行（実行未確認）。
