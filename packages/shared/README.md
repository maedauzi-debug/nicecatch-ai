# @nicecatch/shared

`poc`・`functions`・`web` が共有する型定義とロジック。利用側は `src/index.ts` 経由でimportする。

## モジュール

| モジュール | 内容 |
| --- | --- |
| `types/candidate.ts` | 候補・コメント・リアクションなどの型 |
| `config/keywords.ts` | 感謝ワードとリアクションの辞書。`setExtractionConfig()` で差し替えできる |
| `config/categories.ts` | 貢献カテゴリの統制語彙 |
| `config/gratitudeQuality.ts` | 感謝の種類の分析（定型の挨拶などの区別） |
| `config/contributionType.ts` | 貢献タイプの分類 |
| `config/quotationDetector.ts`、`config/quoteDetection.ts` | 引用・転記の検出 |
| `lib/contributionInsight.ts` | 貢献の内訳の集計 |
| `lib/feedbackMetrics.ts` | 採用・却下の集計（抽出の改善材料） |
| `lib/oneOnOneSelection.ts`、`lib/oneOnOneDocument.ts` | 1on1資料の候補選択とMarkdown生成 |
| `lib/piiMasking.ts` | 個人情報のマスキング |
| `lib/graphClient.ts` | Graph APIクライアント |
| `lib/accessScope.ts` | 対象チーム・チャネルの許可リスト検証 |
| `lib/teamsMessages.ts` | チャネルのメッセージと返信の取得 |
| `lib/logger.ts`、`lib/asyncUtil.ts` | ロガー、待機と再試行の補助 |

## 設計原則

認証情報と許可リストは引数で受け取る。`.env` やアプリケーション設定をこのパッケージから直接読まない。PoC・Functions・Webで設定の読み方が違うためである。

```ts
import { setExtractionConfig } from "@nicecatch/shared";

setExtractionConfig({ positiveReactions: ["like", "heart", "laugh"] });
```

## ビルドとテスト（ルートで実行）

```bash
npm run build --workspace=@nicecatch/shared   # 変更後は必須。他パッケージはdistを参照する
npm run test --workspace=@nicecatch/shared    # 179件（2027-01-01時点）
```
