# infra/sql/

Azure SQL DatabaseのDDLと権限設定。マイグレーションツールは使わず、連番のファイルを手動で適用する。

## ファイル

| ファイル | 内容 |
| --- | --- |
| `001_init_schema.sql` | 初期スキーマ |
| `002` 〜 `006` | 取得状況、冪等性キー、1on1予定、メールアドレス、通知履歴 |
| `007_better_auth_tables.sql` | 認証（Better Auth）のテーブル |
| `008_batch_log_running_status.sql` | バッチ状態に `running` を追加 |
| `009_connection_baseline.sql` | 接続（テナント）関連の定義の記録。**001〜008適用済みで業務データが0件の新規環境だけで使う** |
| `010` 〜 `012` | 接続単位のメンバーシップ、親メッセージと削除理由の列、削除理由の制約 |
| `013_web_app_candidate_grants.sql` | Web Appへの列単位の権限付与 |
| `manual_setup_managed_identity.sql` | Managed IdentityのDBユーザー作成（手動で一度だけ実行） |

## 適用時の注意

- 番号順に適用する。各ファイル冒頭の前提条件を確認する。
- `013` は特定のWeb Appのユーザー名を直接指定している。自分の環境の名前に置き換える。また、そのユーザーが先に作成されている必要がある。
- このリポジトリの権限設定だけでは、アプリの動作に必要な権限はそろわない。たとえばFunction Appへの `GRANT` は `T_CHANNEL_FETCH_STATUS` の分だけである。
- 一から適用して動作を確認した記録はない。

```bash
sqlcmd -S <サーバー名>.database.windows.net -d <DB名> -G -i 001_init_schema.sql
```
