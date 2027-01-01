# @nicecatch/web

本人と管理者向けのWeb UI。Next.js（App Router）、認証はBetter Auth（Microsoft Entra ID）、DBはAzure SQL（Kysely）。

## 画面

| パス | 内容 |
| --- | --- |
| `/` | トップ |
| `/login` | Microsoftアカウントでのサインイン |
| `/self` | 本人の一覧。振り返りフラグ、コメント、上司への共有停止と解除、削除申請、JSONでのエクスポート |
| `/manager` | 管理者のダッシュボードと一覧。採用、非表示、コメント、一括採用 |
| `/manager/schedule` | 1on1予定の登録 |
| `/manager/one-on-one` | 1on1資料（Markdown）の生成 |

## API

- 認証：`/api/auth/[...all]`
- 本人（`/api/self/candidates`）：一覧、`comments`、`delete-request`、`hide`、`unhide`、`self-use`
- 管理者（`/api/manager`）：`candidates` の一覧・`adopt`・`comments`・`hide`・`bulk-adopt`、`schedule`

## 権限とデータの分離

- 本人の操作は、対象の候補が自分のものである場合だけ許可する。
- 管理者の操作は、組織関係（`M_ORG_RELATION`）で配下と確認できた候補だけに限る。
- 接続（テナント）はサーバー側でセッションから解決し、業務データの検索と更新は `connection_id` で絞り込む。

## UXの方針

- 「候補」ではなく「見つかった行動」と呼ぶ。
- 点数、順位、メンバー間の件数比較を表示しない。
- 状態を色だけで区別しない。
- 0件のときに、貢献がなかったと受け取られる文言を使わない。

## 開発（ルートで実行）

```bash
npm run build --workspace=@nicecatch/shared
npm run build --workspace=@nicecatch/functions   # webが型と処理を参照する
npm run dev --workspace=@nicecatch/web
npm run test --workspace=@nicecatch/web          # 338件（2027-01-01時点）
```

環境変数は `.env.example` を参照する。`next build` にも `AZURE_CLIENT_ID_WEB` と `AZURE_CLIENT_SECRET_WEB` が必要。

## 注意点

- ESLintは、このパッケージだけ9系を使う。`eslint-config-next` が使うプラグインが10系で動かないため。
- `better-auth` には既知の脆弱性情報がある（ルートのREADME「依存関係と脆弱性」）。
- 実環境での動作確認は、このREADMEの対象外。
