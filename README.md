# NiceCatch AI — モノレポ

Teams上の感謝・貢献シグナルを抽出し、1on1を支援するツール。

**人を点数化せず、順位も付けない。** 見落とされがちな「ナイスキャッチ」を拾い、対話のきっかけにすることを目指した自主開発プロジェクトです。

## 見てほしいところ

| 設計の工夫 | 内容 | コード（`packages/`配下） |
| --- | --- | --- |
| 本人が先に確認する | 候補は、まず本人だけに見える。本人が非表示にした候補は、管理者には存在も見えない。確認期間が過ぎた候補は、管理者に公開される | `functions/src/lib/visibilityFilter.ts` |
| 信頼度はAIに決めさせない | 感謝キーワード・リアクション・返信などの信号から、ルールで算出する | `functions/src/lib/confidenceCalculator.ts` |
| 手柄の取り違えを防ぐ | 「〜さんが対応した」のような文は、投稿者の功績にしない。取りこぼしより誤帰属の防止を優先する | `functions/src/lib/thirdPartyAttributionDetector.ts` |
| AIの出力をそのまま信じない | 形式、カテゴリの語彙、否定的な人物評価、指示の書き換えの形跡を検査する | `functions/src/lib/aiOutputValidator.ts` |
| AIに渡す前に伏せる | メールアドレス・電話番号などをマスキングする | `shared/src/lib/piiMasking.ts` |
| 読む範囲を絞る | メッセージ取得の前に、許可リストにないチャネルを拒否する | `shared/src/lib/teamsMessages.ts` |

- **自動テスト：** 1,200件が全件成功（2027-01-01、下記の記録）。
- **意地悪なテストデータ：** 罠ケース29件、誤帰属ケース20件、AI向けレッドチームのケース59件を用意している（`functions/src/demo/`）。件数はケースの定義数で、AIの正答率を示すものではない。
- キーワードや文の形による検出には限界があり、すべての誤りを防げるわけではない。

## 開発で実際にぶつかった話

- **「田中さんのおかげで」事件：** 伊藤さんの「田中さんのおかげで助かりました」という投稿にリアクションが付くと、伊藤さんの功績として記録されていた。20ケースで調べて構造的な欠陥と分かり、帰属の検出を追加した。
- **直しすぎ事件：** 今度は「設定を変更して解決しました。皆さんのおかげです」まで候補から外れた。本人の完了した行動が書かれていれば、本人の貢献として扱うようにした。
- **区切り記号の偽装：** AIに渡すデータの区切りと同じ文字列を本文に書くと、境界を偽装できた。本文側の文字列を無害化して対処した。
- **社員番号と間違えた：** 桁数だけで判定すると「PR #12345」や金額まで伏せ字になった。「社員番号：」などのラベルがある場合に限った。
- **感謝が本人に見えない：** 「@田中さん レビューありがとうございました」が、リアクションがないと信頼度「低」になった。メンション経路は「中」を基準にした。

## このツールに込めた狙い（仮説）

裏テーマは「ありがとうの習慣化」。感謝を伝えられた人がその後の手助けに前向きになることは、実験研究で報告されている（[Grant & Gino, 2010](https://pubmed.ncbi.nlm.nih.gov/20515249/)）。ただし、本ツールで感謝が増えるか、習慣になるかは検証していない。

## 概要

本リポジトリは、性質の異なる2つのAzureリソースを単一リポジトリ内で扱う。

- **バッチ処理**（Azure Functions）：Teamsメッセージの取得・AI分析（JOB-00〜08）
- **Web UI**（App Service／Next.js）：本人画面・管理者画面・システム管理画面

この2つは、型定義（`Candidate`等）・Graph APIクライアント・アクセス範囲の許可リスト検証（FR-109）
といったロジックを共有する必要がある。別リポジトリに分けると、この共有ロジックを別パッケージとして
公開・バージョン管理する手間が発生し、自主開発の規模には見合わない。そのため単一リポジトリ内で
npm workspacesを使い、パッケージ単位で分割する構成にしている。

## 処理の流れ

1. 毎日、対象チャネルのメッセージと返信を取得する（JOB-01）。
2. 個人情報を伏せて、感謝や貢献の候補を抽出する（JOB-02）。
3. AI（Claude）が内容をまとめ、出力を検証して登録する（JOB-03）。
4. まず本人が確認する。確認期間が過ぎると管理者に公開される（JOB-04・05）。
5. 管理者は採用やコメントを行い、1on1資料を作る。

各JOBの一覧は [packages/functions/README.md](packages/functions/README.md) を参照。テナント2つ分の取得に対応するトリガーがある（Connection IDは仮の固定値）。

## 公開範囲

- 本リポジトリは閲覧用に公開している。
- 要件定義書・基本設計書・PoC計画書・監査記録などの設計文書は、本リポジトリに含めていない。
  コード内のコメントや各READMEにある「基本設計書○節」「FR-○○○」などの表記は、この公開していない設計文書の節番号・要件番号への参照である。
- ドメイン名・アドレス・テナントID・接続IDは、実際の値を含めていない。テストや設定例に現れる値は、
  動作を示すためのダミー値である。
- `infra/` のコメントとSQLには、開発環境を想定したリソース名（`nicecatchdb`、`web-nicecatch-dev` など）が残っている。
  自分の環境で使う場合は置き換える。
- `infra/bicep/main.bicep` の `ACS_EMAIL_SENDER` の値は、デプロイできないサンプル値（GUID部分を全て0にしたもの）である。

## 構成

```
packages/
  shared/     @nicecatch/shared   型定義・Graph APIクライアント・アクセス制御ロジックのコードを含む
  poc/        @nicecatch/poc      PoC検証スクリプトを含む
  functions/  @nicecatch/functions Azure Functions。src/jobs/ 配下に
                                    .tsファイル10件、Azure SQL（mssql）を利用するコードを含む
  web/        @nicecatch/web      Web UI。認証（Better Auth）のコード、
                                    Azure SQL（kysely）を利用するコード7件、画面6件
                                    （/・/login・/self・/manager・/manager/schedule・
                                    /manager/one-on-one）とAPIルート13件を含む。
                                    実環境での動作確認は本READMEの記載対象外
infra/
  sql/        Azure SQLのDDLを含む
  bicep/      Azureリソース定義。bicep build・lint は成功（2027-01-01）。
                                    一からのデプロイは確認していない
```

各パッケージの詳細な現状は、それぞれの`README.md`を参照。

### 設計上のポイント：sharedパッケージは実行環境を知らない

`packages/shared`のGraph APIクライアント（`graphClient.ts`）やアクセス制御（`accessScope.ts`）は、
認証情報や許可リストを**引数として受け取る**設計にしている。PoC・Functions・Web UIそれぞれの
「設定をどこから読むか」（`.env`・Azure Functions App Settings・DBのM_TARGET_CHANNELテーブル等）
の違いをsharedパッケージが知らずに済むようにするためである。

この設計は最初から存在したわけではない。当初はPoCの`.env`読み込みロジックにGraph APIクライアントが
直接依存しており、Functions・Web UIから使う段階で必ず作り直しが必要になる状態だった。
コード量が少ない今のうちに直しておくことで、後からの手戻りを避けている。

## 前提

- Node.js 22.13 以上（package.json の engines.node は >=22.13.0、CI は Node 24）。

### 環境変数

必要な変数名と用途は、各パッケージの `.env.example` を参照する（値はプレースホルダーのみ）。

| パッケージ | サンプル | 読み込み方式 |
| --- | --- | --- |
| `packages/functions` | `packages/functions/.env.example` | dotenvを使わない。Azure Functionsのアプリケーション設定、またはシェルの`export`で与える |
| `packages/web` | `packages/web/.env.example` | dotenvを使わない。App Serviceのアプリケーション設定、またはNext.jsの`.env.local`で与える |
| `packages/poc` | `packages/poc/.env.example` | dotenvを使う。`packages/poc/.env`を置くと自動で読み込まれる |

各 `.env.example` に記載されている変数名（値は記載しない）：

| パッケージ | 変数名 |
| --- | --- |
| `packages/functions` | `AZURE_SQL_SERVER`、`AZURE_SQL_DATABASE`、`ACS_ENDPOINT`、`ACS_EMAIL_SENDER`、`AI_PROVIDER`、`ANTHROPIC_API_KEY`、`AZURE_TENANT_ID`、`AZURE_CLIENT_ID`、`AZURE_CLIENT_SECRET`、`AZURE_TENANT_ID_JOB00B`、`AZURE_CLIENT_ID_JOB00B`、`AZURE_CLIENT_SECRET_JOB00B`、`AZURE_TENANT_ID_JOB01`、`AZURE_CLIENT_ID_JOB01`、`AZURE_CLIENT_SECRET_JOB01`、`AZURE_TENANT_ID_JOB01B`、`AZURE_CLIENT_ID_JOB01B`、`AZURE_CLIENT_SECRET_JOB01B`、`POC19_CASE_IDS`、`POC19_OUTPUT_PATH` |
| `packages/web` | `AZURE_CLIENT_ID_WEB`、`AZURE_CLIENT_SECRET_WEB`、`BETTER_AUTH_SECRET`、`BETTER_AUTH_URL`、`AZURE_SQL_SERVER`、`AZURE_SQL_DATABASE` |
| `packages/poc` | `AZURE_TENANT_ID`、`AZURE_CLIENT_ID`、`AZURE_CLIENT_SECRET`、`POC_TEAM_ID`、`POC_CHANNEL_ID`、`LOG_LEVEL`、`AZURE_OPENAI_ENDPOINT`、`AZURE_OPENAI_API_KEY`、`AZURE_OPENAI_DEPLOYMENT`、`AZURE_OPENAI_API_VERSION`、`AZURE_OPENAI_ORG_CONTEXT` |

`packages/web`は`next build`の時点でも`AZURE_CLIENT_ID_WEB`と`AZURE_CLIENT_SECRET_WEB`を必要とする
（ページ設定の収集で`lib/auth.ts`が評価されるため）。CIでは`.github/workflows/ci.yml`がダミー値を
与えている。値はビルド成果物に埋め込まれず、実行時に`process.env`から読む。

秘密値はリポジトリに置かない。本番ではアプリケーション設定からKey Vault参照で解決する運用とする。

### 動作に必要なサービス（種類のみ）

- Anthropic API（Claude） — 候補のAI分析
- Azure Functions — バッチJOBの実行（Timer Trigger）
- Azure App Service — Web UIのホスティング
- Azure SQL Database — 候補・ユーザー・組織関係・通知履歴の保存
- Azure Key Vault — シークレットの保管（アプリ設定からKey Vault参照で解決）
- Azure Communication Services / Email — 通知メールの送信
- Microsoft Entra ID のアプリ登録2種 — バッチのMicrosoft Graph用と、Web認証用
- Application Insights / Log Analytics — ログと実行履歴の確認

インフラ定義は`infra/bicep/main.bicep`、DBのマイグレーションは`infra/sql/`にある。

## セットアップ

**未検証：** 本リポジトリの内容だけで一から構築して動作確認した手順は、本READMEには記載していない。
以下はコマンドの記載であり、公開用の状態での実行確認は行っていない。

```bash
npm ci                                          # ルートで一度実行すればワークスペース全体が入る
npm run build --workspace=@nicecatch/shared    # sharedパッケージをビルド（poc実行前に必須）
cp packages/poc/.env.example packages/poc/.env # 値を編集する
```

`.env`の設定内容は`packages/poc/.env.example`を参照。値の取得方法は本リポジトリには記載していない。

**`npm install`ではなく`npm ci`を使うこと。** 検証の結果、初回セットアップで`npm install`を使うと、
webパッケージのESLintツールチェーンの依存解決がpackage-lock.jsonと異なる形になり、
`npm error code ELSPROBLEMS`で失敗するケースを確認した（root用のESLint 10とweb専用のESLint 9系が
競合する形で解決されてしまうため）。`npm ci`はpackage-lock.jsonの内容を厳密に再現するため、
この問題が起きない。以後、依存関係を追加・変更した場合は必ず`npm install`を実行してlockfileを
更新した上でコミットし、他の人（自分自身も含む）は`npm ci`でセットアップする運用とする。

### CI

`.github/workflows/ci.yml`は、push・PRのたびに2つのジョブを実行する（Node 24、ubuntu-latest）。

- `verify`：`npm ci`、sharedとfunctionsのビルド、typecheck・lint・test・format:checkを個別のステップで実行し、
  最後に全パッケージをビルドする。`npm audit`の結果には影響されない。
- `audit`：`npm audit`の結果（severity別の件数と対象パッケージ）をジョブのサマリーに出力し、
  high以上の脆弱性があれば失敗する。現時点では失敗する（下記「依存関係と脆弱性」）。

ローカルの`npm run verify`は、上記と異なり、最後の`npm audit --audit-level=high`が失敗すると
全体が失敗する。

GitHub Actionsでは、2027-01-01にコミット `761298e`（[PR #1](https://github.com/maedauzi-debug/nicecatch-ai/pull/1)）で `verify` が成功し、`audit` は上記の理由で失敗した。

### よく使うコマンド（ルートで実行）

```bash
npm run verify       # typecheck + lint + test + format:check + npm audit
                     # testの対象はshared・functions・web。pocはtestスクリプトがなく対象外
npm run build         # sharedを先にビルドしてから全パッケージをビルド
npm run test           # 全ワークスペース（shared・functions・web）の自動テスト（vitest）
npm run test:coverage  # functionsパッケージのカバレッジレポート（数値は未検証）
npm run demo --workspace=@nicecatch/functions   # 実データなしで抽出ロジックを動かすローカルシミュレーション
npm run poc:01        # PoC-01実行
npm run poc:02        # PoC-02実行
npm run dev --workspace=@nicecatch/web   # Web UIの開発サーバー
```

VS Codeの「実行とデバッグ」パネルからも `.vscode/launch.json` 経由でPoC-01・02をブレークポイント付きで実行できる。

### sharedパッケージを変更した後の注意

`packages/shared`のコードを変更したら、`npm run build --workspace=@nicecatch/shared`を実行しないと
`packages/poc`（や将来のfunctions/web）に変更が反映されない（distの内容が古いまま参照され続ける）。
これを毎回手動で意識するのが煩雑になってきたら、`tsc --build`（プロジェクト参照のインクリメンタルビルド）
や`nx`/`turborepo`のようなビルドオーケストレーションツールの導入を検討する。現時点ではパッケージ数が
少なくオーバーヘッドの方が大きいため導入していない。

## 既知の制限・未対応

- 実環境での動作確認は、このREADMEの記載対象外。
- Azure OpenAI のクライアント実装（`packages/functions/src/lib/azureOpenAiClient.ts`）とその自動テストがあり、
  JOB-03 のファクトリ関数 `createAzureOpenAiAnalyzer()` がそのクライアントを呼び出している。ただし、
  このファクトリ関数を呼ぶコードは見つからず、環境変数 `AI_PROVIDER` による選択は `claude` のみを
  受け付け、未設定の場合もそれ以外の値の場合も例外になる。
- `infra/bicep` は build・lint に成功しているが、AIと一部の認証の設定値が定義されておらず、このままでは全機能は動かない（[infra/bicep/README.md](infra/bicep/README.md)）。Azure OpenAIのリソースは定義されているが、現在の本番の経路では使わない。
- `infra/sql` の権限設定だけでは、アプリの動作に必要な権限はそろわない（[infra/sql/README.md](infra/sql/README.md)）。
- Azure 環境を一から構築して動作確認した手順は記載していない。
- `actionlint`（GitHub Actions ワークフローの構文・意味検証）は**実行していない**。このリポジトリに
  導入しておらず、実行結果の記録もリポジトリ内に存在しない。
- E2E テストの実施状況は、このREADMEでは記録していない。
- 通知メールの実際の受信と、管理者向けダイジェストの配信は、未検証である。
- Azure 上での運用は確認対象外であり、本リポジトリはソースコードの公開に限る。
- JOB-04 の送信前の確認処理について、実装済みであるとは記載しない。
- FR-604（削除申請）の期間は、暦日の7日として実装している。要件の解釈のうち、残る点は未決定である。
- `local.settings.example.json` は置いていない。必要な設定項目は「環境変数」の各 `.env.example` を参照する。
- 要件ごとの確認の基準は、要件の種類で分けている。拒否などの防御の動作を求める要件は、単体テストでその動作を
  直接確認したケースを根拠とし、それ以外の要件は、実環境のログを根拠とする。
- 次の事項は V1 の範囲外とし、V2 の設計で検討する（設計上の根拠が不足しているもの、または未実装のもの）。
  - JOB-05・JOB-08 におけるテナント単位の分離
  - `M_SYSTEM_PARAM` による設定値の管理
  - 監査ログ
  - アラート
  - 設計文書と実装の不一致の解消

### テストの実行結果（記録）

下記は実行した結果の記録である。2026-12-19 までは開発環境（Windows）で、2026-12-03 までは Node 20.20.2・npm 10.8.2、
2026-12-19 は Node 24.19.0 で実行した。2027-01-01 は Linux の作業環境で Node 24.24.0 を使い、コミット `31a4dd9` に対して実行した。
表はいずれも GitHub Actions での結果ではない（GitHub Actions の結果は「CI」を参照）。

| 実行日（JST） | コマンド | 結果 |
| --- | --- | --- |
| 2026-12-02 | `npm run test` | shared 179件・functions 683件は全件成功。web は338件中2件が30000msでタイムアウトし失敗 |
| 2026-12-03 | `npm run release-check` | test は shared 179件・functions 683件・web 338件（合計1,200件）が全件成功。typecheck・lint・format:check は失敗の出力なし。最後の `npm audit --audit-level=high` で失敗し、終了コード1 |
| 2026-12-19 | build（shared・functions）、`npm run typecheck`・`lint`・`test`・`format:check`、`npm run build` | `tedious` の更新後に実行。すべて終了コード0。test は shared 179件・functions 683件・web 338件（合計1,200件）が全件成功 |
| 2026-12-19 | 同上 | `@azure/identity` の更新と Node.js の要件の変更の後に実行。すべて終了コード0。test は合計1,200件が全件成功 |
| 2027-01-01 | `npm ci`、build（shared・functions）、`typecheck`・`lint`・`test`・`format:check`、`npm run build` | すべて終了コード0。test は shared 179件・functions 683件・web 338件（合計1,200件）が全件成功 |

#### テストのタイムアウト

- 負荷の高いマシンでは、既定のタイムアウト（テスト5000ms、フック10000ms）を超えて失敗するテストがあった。
  functions では各JOBのTriggerの登録を確認するテスト、web では一部の画面データ取得のテストである。
- そのため、次の値を設定している。実測で確認した値は30000msのみである。
  - `packages/functions/vitest.config.ts`：Triggerのテスト11ファイルに限り `testTimeout` 30000ms
  - `packages/web/vitest.config.ts`：`testTimeout` 30000ms、`hookTimeout` 30000ms
- 30000msの設定でも、負荷の高い条件では失敗した記録がある。
  - functions：3回の実行のうち1回で2件
  - web：1回の実行で2件（`managerPageFetch`・`selfPageFetch` の「API成功時」のテスト）
- タイムアウトする理由は確認していない。

#### その他

- カバレッジ（`npm run test:coverage`）の数値は記録していない。
- 自動テストのコードの静的な照合では、HTTP 呼び出し・DB 接続の開始・クエリ実行の呼び出しは見つかっていない
  （2026-10-13 時点）。実行時の外部通信の有無を観測した記録はない。

### 依存関係と脆弱性

`npm audit` の結果（測定日 2027-01-01 JST）：

| critical | high | moderate | low | 合計 |
| --- | --- | --- | --- | --- |
| 3 | 7 | 13 | 1 | 24 |

- critical：`better-auth`、`cross-spawn`、`vite`
- high：`brace-expansion`、`js-yaml`、`jsdom`、`parse5`、`source-map-js`、`ws`、`zod`
- 2026-12-19 の測定（22件：critical 3・high 5・moderate 13・low 1）からの変化は、`jsdom`・`parse5` の追加である。この間、依存関係は変えていない。
- 2026-12-19 の測定では、2026-12-03 の測定（23件：critical 2・high 8・moderate 12・low 1）からの変化は、依存関係を変えていない間に公開された脆弱性情報によるものだった
  （`tedious`・`semver` の追加、`vite` の critical への変更、`cross-spawn` への情報の追加）。
- 対応状況：
  - `tedious` は 20.4.1 に更新済みで、上記の一覧には含まれない（GHSA-2mw9-3rwf-qwcg：high）。
  - `next` は 16.4.6 に更新済みで、上記の一覧には含まれない。
  - `better-auth` は 1.7.1 のまま更新していない（下記）。
  - `@azure/identity` は 4.14.1 に更新済み（`@azure/msal-node` は 5.4.3 から 7.2.5 に上がった）で、
    上記の一覧には含まれない（`@azure/msal-node`：GHSA-xcx6-jx8p-x3h5：high）。
    4.14.1 は Node.js 22 以上を要求するため、`engines.node` を `>=22.13.0` に、CI を Node 24 に変更した。
    多くの `@azure/*` パッケージ・`kysely`・`tedious` も、以前から Node.js 22 以上を要求している。
  - その他のパッケージは更新していない。`npm audit` は、すべてについて修正版がある（fixAvailable）と表示している。ただし `jsdom`・`parse5` の修正は、`jsdom` のメジャーバージョン更新（31.3.0）になる。
- 脆弱性がないことを示すものではない。

#### Better Auth を更新していない理由

- `better-auth` 1.7.1 は、1.7.7 未満を対象とする既知の脆弱性情報の範囲に含まれる
  （GHSA-965c-763c-88jm：critical、GHSA-r4xp-prcw-77qf：high、GHSA-44jh-23m7-hpcf：low）。
- 2027-01-01 の測定では、1.7.16 未満を対象とする GHSA-q747-mqgr-4gh7（high）も表示される。
- Better Auth の 1.7.0〜1.7.2 は、account テーブルの `issuer` 列と、(issuer, accountId) の一意インデックスを必要とし、
  1.7.3 でこの要件はなくなった。
- 本アプリは、Microsoft Entra ID のテナントを `account.issuer` から判定している。そのため更新には、
  テナント判定の作り直しと DB のマイグレーションが必要になり、別の作業として扱う。

各パッケージの詳細は、[functions](packages/functions/README.md)・[web](packages/web/README.md)・[shared](packages/shared/README.md)・[poc](packages/poc/README.md) のREADMEを参照。

## ライセンス

- 本リポジトリは閲覧用に公開している。LICENSE ファイルは置いていない。
- 各 `package.json` の `license` は `UNLICENSED` である。本READMEは、閲覧以外の再利用・複製・改変・再配布の許諾を
  追加で与えるものではない。
- 一方、GitHub上の公開リポジトリは、GitHubの利用規約に基づき、他のGitHubユーザーが閲覧およびフォークできる。
  この点は上記の `UNLICENSED` や本READMEによって変わらない。
- 依存パッケージのライセンスは `package-lock.json` の license フィールドを参照すること。
