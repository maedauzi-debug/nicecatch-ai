# @nicecatch/shared

`packages/poc`・`packages/functions`（フェーズ2）・`packages/web`（フェーズ2）が共有する
型定義・Graph APIクライアント・アクセス制御ロジック。

## 公開しているもの（`src/index.ts`経由でimportする）

| モジュール | 内容 |
|---|---|
| `types/candidate.ts` | `Candidate`・`CandidateComment`・`CandidateReaction`等の型（基本設計書6.2節のDBスキーマに対応） |
| `config/keywords.ts` | 感謝ワード・リアクションの辞書（要件定義書9.1節）。`setExtractionConfig()`で実行時に差し替え可能（汎用性のための設計。下記参照） |
| `lib/logger.ts` | 構造化ロガー。`setLogLevel()`で明示的に設定する（特定の環境変数形式に依存しない） |
| `lib/graphClient.ts` | Graph APIクライアント生成（認証情報を引数で受け取る）・429リトライ |
| `lib/accessScope.ts` | アクセス範囲の許可リスト検証（FR-109）。許可リストを引数で受け取る |
| `lib/teamsMessages.ts` | チャネルメッセージ・返信の取得（基本設計書4.2節 JOB-01相当） |

## 設計原則：「引数で受け取る」を徹底する

このパッケージのどの関数も、`.env`やAzure Functions App Settingsのような特定の設定源を
直接読みにいくコードを書かないこと。認証情報・許可リストは、呼び出し側（poc/functions/web）が
自分の設定源から組み立てて引数として渡す。

理由：PoC・Functions・Web UIは設定の取得方法がそれぞれ異なる
（単一の`.env`ペア → DBのM_TARGET_CHANNELテーブル → セッション情報 等）。
sharedパッケージがどれか1つに依存すると、他のパッケージから使う際に必ず作り直しが発生する。

## ビルド

```bash
npm run build --workspace=@nicecatch/shared
```

これを実行しないと、他パッケージから見える`dist/`の内容が更新されない。

## 汎用性のための設計：キーワード・リアクション設定の外部化

`config/keywords.ts`の感謝ワード・リアクションは、要件定義書9.1節の初期値をハードコードで
持ちつつ、`setExtractionConfig()`で実行時に差し替えられる設計にしている。

```ts
import { setExtractionConfig } from "@nicecatch/shared";

// 例：起動時にM_SYSTEM_PARAMから読み込んだ値で上書きする
setExtractionConfig({
  keywordsJa: [...defaultKeywords, "乙です", "お疲れ様です"], // 自社独自の言い回しを追加
  positiveReactions: ["like", "heart", "laugh"], // PoC-02の実測結果を反映
});
```

これにより、①PoC-02（PoC計画書）の実測結果を反映する、②導入先チームの言語運用に合わせて
チューニングする、のいずれもソースコードを直接書き換えずに行える。ロガーの`setLogLevel()`と
同じパターン（実行時設定の注入）を踏襲している。
