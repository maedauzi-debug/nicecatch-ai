# @nicecatch/poc

PoC計画書のPoC-01・PoC-02に対応する検証スクリプト。

## セットアップ

前提：モノレポルートで`npm install`と`npm run build --workspace=@nicecatch/shared`を実行済みであること。

### 1. 前提環境

- Node.js 20以上
- 検証用のMicrosoft 365テナント（本番テナントとは別。PoC計画書 4節を参照）
- Entra IDにアプリを登録し、以下のアプリケーション権限を管理者同意済みにしておく（要件定義書 8.2節）
  - `ChannelMessage.Read.All`
  - `Team.ReadBasic.All`
  - `Channel.ReadBasic.All`
  - `User.Read.All`
- 検証用チームに、パブリックチャネルを1つ以上作成し、テスト投稿を用意しておく

### 2. 環境変数の設定

```bash
cp .env.example .env
```

`.env`を開き、Entra IDアプリの`テナントID`/`クライアントID`/`クライアントシークレット`、
および検証用の`チームID`/`チャネルID`を入力する。

`.env`は`.gitignore`対象。**絶対にコミットしないこと**。

チームID・チャネルIDの調べ方：Teams管理センター、または
[Graph Explorer](https://developer.microsoft.com/graph/graph-explorer)で
`GET /me/joinedTeams`等を実行して確認する。

### 3. 実行

```bash
npm run poc:01   # PoC-01：Graph API接続確認
npm run poc:02   # PoC-02：リアクション種別確認
```

実行前に、検証用チャネルに以下のようなテスト投稿を用意しておくこと（要件定義書9.1節のパターンを参照）。

- 感謝キーワードを含む投稿（例：「対応ありがとうございます」）
- リアクション（👍 ❤️ 😆 😮 😢 😠、および拡張絵文字）を付けた投稿
- スレッド返信付きの投稿

`npm run poc:02`の結果は、`packages/shared/src/config/keywords.ts`の`setExtractionConfig()`で
`positiveReactions`を実測値に設定する（または既定値を更新する）ために使う。

## ディレクトリ構成

```
src/
  config/env.ts     PoC専用の環境変数読み込み・検証（単一チーム・チャネルの許可リストを組み立てる）
  lib/pocOutput.ts  PoC実行結果をJSONファイル（poc-output/）に保存
  poc/
    poc01-connectivity.ts   PoC-01
    poc02-reactionTypes.ts  PoC-02
```

Graph APIクライアント・アクセス制御・型定義は`@nicecatch/shared`から利用する（このパッケージには置かない）。

## 設計上の注意点

- **`@nicecatch/shared`の変更は都度ビルドが必要**：`npm run build --workspace=@nicecatch/shared`を
  実行しないと、このパッケージから見える`@nicecatch/shared`の中身が古いままになる。
- **対象チーム以外へのアクセスは、コードでしか防げない**：`ChannelMessage.Read.All`等のアプリケーション権限は、
  付与するとテナント内の全チーム・全チャネルにアクセス可能になる。これをチーム単位に技術的に制限する
  Microsoft Graph／Entra ID側の標準機能は存在しない（Application Access Policyはオンライン会議関連の
  権限にのみ適用され、この権限には適用されないことを公式ドキュメントで確認済み）。そのため
  `@nicecatch/shared`の`accessScope`が、許可リスト外のteamId/channelIdへのAPI呼び出しを
  アプリケーション層で拒否する唯一の防波堤になっている。
- **ログレベルの取得と`loadPocEnv()`の分離**：`@nicecatch/shared`のロガーはPoC固有の環境変数検証に
  依存しない設計にしている。ロガー自身が「環境変数不足のエラー」を報告する役目を持つため、
  依存させると報告しようとして再び例外が起きる循環が発生するため（実機確認で発見・修正）。
- **リアクション種別は未確定**：既定のポジティブリアクション（`packages/shared/src/config/keywords.ts`の
  `DEFAULT_POSITIVE_REACTIONS`、`setExtractionConfig()`で実行時に差し替え可能）は暫定値。
  PoC-02の結果で更新すること。
