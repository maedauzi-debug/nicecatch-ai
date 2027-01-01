# @nicecatch/functions

Azure Functions（バッチ処理）。Teamsメッセージの取得、候補の抽出とAI分析、通知、データ削除を行う。

## JOBとトリガー

時刻は日本時間（`infra/bicep/main.bicep` の `WEBSITE_TIME_ZONE` を前提とする）。

| JOB | 起動 | 内容 | 本体（`src/jobs/`） |
| --- | --- | --- | --- |
| JOB-00 | 00:50 | Entra IDのユーザー・組織関係の同期 | `job00SyncMaster.ts` |
| JOB-01 | 01:00 | 対象チャネルのメッセージ取得。中でJOB-02・03を呼ぶ | `job01FetchMessages.ts` |
| JOB-02 | JOB-01から | マスキングと候補の抽出（DBには保存しない） | `job02ProcessMessages.ts`、`job02RunWithGraphApi.ts` |
| JOB-03 | JOB-02の後 | AI分析、出力の検証、候補の登録 | `job03RegisterCandidates.ts` |
| JOB-04 | 01:40 | 本人向けの日次通知 | `job04DailyNotification.ts` |
| JOB-05 | 01:45 | 確認期間を過ぎた候補を管理者に公開 | `job05ExpireSelfReviewPeriod.ts` |
| JOB-06 | 02:00 | 翌日に1on1予定がある管理者への通知 | `job06ManagerDigest.ts` |
| JOB-07 | 02:10 | 退職者の検知と論理削除 | `job07TerminatedUserDeletion.ts` |
| JOB-08 | 02:20 | 90日超過、本人の削除申請（暦日7日）、退職者（30日）のデータの物理削除 | `job08DataDeletion.ts` |

- JOB-00・01は、2つ目のテナント用のタイマー（`*TriggerB.ts`）を持つ。Connection IDは `src/lib/defaultConnection.ts` の固定値（仮の値）。
- JOB-01には、手動で呼び出す検証用のHTTPトリガーがある（`authLevel: function`、A・Bの2つ）。

## 構成

| ディレクトリ | 内容 |
| --- | --- |
| `src/functions/` | Timer Trigger・HTTP Trigger（配線） |
| `src/jobs/` | JOBの処理本体 |
| `src/lib/` | 抽出、AI呼び出し、出力検証、可視性フィルタ、メール送信など |
| `src/repositories/` | Azure SQL（mssql）へのアクセス |
| `src/demo/` | ローカルのシミュレーションと検証用データ・スクリプト |

## AI分析

- 環境変数 `AI_PROVIDER` は `claude` のみを受け付ける。`ANTHROPIC_API_KEY` が必要で、モデル名はコードで `claude-sonnet-4-6` を指定している。
- 未設定や他の値の場合は例外になる。仮の分析結果へ黙って切り替えることはしない。
- Azure OpenAIのクライアント（`azureOpenAiClient.ts`）とテストはあるが、本番の経路からは呼ばれない。
- AIの出力は `aiOutputValidator.ts` で検証してから登録する。キーワードによる検査には限界がある。
- AI分析の結果がない候補は登録できないように、`insertSeed()` は分析結果を必須の引数にしている（以前、分析前の候補が登録される不具合があった）。

## コマンド（ルートで実行）

```bash
npm run build --workspace=@nicecatch/shared      # 先にsharedをビルド
npm run test --workspace=@nicecatch/functions    # 683件（2027-01-01時点）
npm run demo --workspace=@nicecatch/functions    # 架空データで抽出ロジックを実行
npm run demo:job02 --workspace=@nicecatch/functions   # スタブの分析で登録・公開・通知まで実行
npm run demo:filter-rate --workspace=@nicecatch/functions   # 合成データでの通過率の参考値
```

## 未確認・未対応

- 自動テストは、実際のAzure・Microsoft Graph・AIへの接続を確認するものではない。
- `infra/bicep` には、AIと一部の認証の設定値が定義されていない（`infra/bicep/README.md`）。
- JOB-05・JOB-08のテナント単位の分離はV2で検討する。
