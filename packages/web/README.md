# @nicecatch/web

本人画面・管理者画面・システム管理画面（基本設計書7節）。Next.js（App Router）。

## 現状（重要）

**モックデータで動く画面が1つあるのみ**（`/self`＝SC-03 本人：一覧）。DB接続・認証（Entra ID SSO）・
他の画面（SC-02, 04〜11）は未実装。

## 実装済み

| パス | 画面ID | 内容 |
|---|---|---|
| `/self` | SC-03 | 本人：一覧。カード形式、件数非強調、状態バッジ（色+テキスト）、エンプティステート対応 |

`lib/mockData.ts`：`@nicecatch/shared`の`Candidate`型に準拠したモックデータ（開発用。本番では使わない）。
`lib/statusBadge.ts`：候補の状態を色だけでなくテキストラベルに変換（基本設計書7.5節アクセシビリティ方針）。

## 反映済みのUX方針（基本設計書10.1節・7.5節）

- 用語は「候補」ではなく「見つかった行動」
- 件数を数値で強調しない
- ランキング・スコア順ソートは実装しない（並び順は日付のみ）
- 状態は色だけで区別しない（テキストラベル必須）
- ゼロ件時は貢献がなかったと受け取られない文言（FR-607）

## 開発

```bash
npm run dev          # 開発サーバー
npm run build         # 本番ビルド
npm run typecheck
npm run lint
```

## 既知の注意点

- Next.js 16系はごく最近のバージョンであり、学習データの知識と実際のAPIが異なる場合がある。
  実装前に`node_modules/next/dist/docs/`で最新の仕様を確認すること。
- `create-next-app`が生成した依存関係で高深刻度の脆弱性（postcss/sharp）が一時的に検出されたが、
  Next.js 16.3.0で修正済み。`npm audit`が再度警告を出したら、まずNext.js自体の新しい安定版が
  出ていないか確認すること（`npm view next dist-tags`）。
- **ESLintのバージョンをルート（^10.8.0）に揃えてはいけない**：`eslint-config-next`が内部で使う
  `eslint-plugin-react`が、ESLint 10の内部API変更（`context.getFilename`の廃止）に対応しておらず、
  `TypeError: contextOrFilename.getFilename is not a function`で即座にクラッシュする。
  `eslint-config-next`のpeerDependenciesは`eslint: '>=9.0.0'`と書かれており10系も許容するように
  見えるが、実際には動かない（実機検証済み）。このパッケージだけESLint 9系を維持し、
  ルートのESLint実行（`npm run lint`）とは別に`npm run lint --workspace=@nicecatch/web`で
  独立して実行する構成にしている。

## 未実装（着手が必要な部分）

- **本人による非表示操作（FR-601）** — 現状の`/self`は閲覧のみで、本人が「これは上司に
  共有しないでほしい」と意思表示する手段が画面上に存在しない。本ツールの根幹（本人優先・
  要件定義書2節）に直結する機能であり、**Web UIで最優先に実装すべき操作**。
  バックエンド側のロジック（状態遷移・可視性フィルタ）は実装・テスト済みのため、
  DB接続とRoute Handlerを繋げば実現できる状態にある。
- 認証（Entra ID SSO。Next.jsの場合next-auth等の導入を検討）
- 他の画面（SC-02本人ダッシュボード、SC-05〜11管理者・システム管理画面）
- DBからの実データ取得（Route Handlersでの実装。モックデータからの置き換え）
- 候補の操作（採用・非表示・コメント・削除申請）のAPI呼び出し
