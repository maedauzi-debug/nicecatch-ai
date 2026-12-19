import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

/**
 * webパッケージのインタラクションテスト用設定。
 *
 * 【位置づけ】このプロジェクトにはこれまでブラウザでの実操作検証手段がなかった
 * （Playwright等のブラウザバイナリがネットワーク制限でダウンロードできないため）。
 * 代替として、jsdom（DOM実装）上で実際のReactコンポーネントをレンダリングし、
 * 実際のクリック・入力イベントを発火させて状態遷移を検証する。
 * これは「ブラウザでの目視確認」そのものではないが、実際のコンポーネントコードの
 * 状態遷移ロジック（useState・onClickハンドラ）を実行するという点で、
 * 静的なHTML構造の確認よりも厳密な検証手段である。
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    maxWorkers: 4,
    // 負荷の高い環境で既定の 5000ms を超えるテストがあるため、テストとフックのタイムアウトを 30000ms にする。
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
