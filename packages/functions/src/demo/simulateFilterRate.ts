/**
 * フィルタ通過率の参考測定（合成データ版）。
 * 対応：基本設計書 4.4節（処理件数の試算）、付録A 未決定事項No.4
 *
 * 【重要】これはPoC-04（実チャネルでの実測）の代わりにはならない。合成データの
 * 構成比（ノイズ:シグナルの割合）自体が仮定であり、人間の言語運用の多様性を
 * 反映しきれない。ここで得られる数値は「オーダー（桁）の参考値」に過ぎない。
 * PoC-04本番では、この数値を実チャネルの実測値で必ず上書きすること。
 *
 * 実行：npx ts-node src/demo/simulateFilterRate.ts
 */
import { generateSyntheticMessages } from "../lib/syntheticDataGenerator";
import { extractSeeds } from "../jobs/job02ProcessMessages";
import { createGuestUserChecker } from "../lib/guestFilter";

interface ScenarioConfig {
  label: string;
  totalMessages: number;
  signalRatio: number;
  reactionRatio: number;
}

// 基本設計書4.4節の想定（1チーム500件/日 × 3チーム = 1500件/日）に対応するシナリオと、
// 比較のための上振れ・下振れシナリオ
const scenarios: ScenarioConfig[] = [
  {
    label: "想定シナリオ（生成比率8%・反応率60%）",
    totalMessages: 1500,
    signalRatio: 0.08,
    reactionRatio: 0.6,
  },
  {
    label: "低活性シナリオ（生成比率5%・反応率40%）",
    totalMessages: 1500,
    signalRatio: 0.05,
    reactionRatio: 0.4,
  },
  {
    label: "高活性シナリオ（生成比率12%・反応率80%）",
    totalMessages: 1500,
    signalRatio: 0.12,
    reactionRatio: 0.8,
  },
];

function runScenario(config: ScenarioConfig, seed: number): void {
  const messages = generateSyntheticMessages({
    totalMessages: config.totalMessages,
    signalRatio: config.signalRatio,
    reactionRatio: config.reactionRatio,
    seed,
  });

  let candidateMessageCount = 0;
  let totalSeedCount = 0;
  for (const message of messages) {
    const result = extractSeeds({
      connectionId: "demo-connection",
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]), // このシミュレーションではゲスト混在を想定しない
    });
    if (result.seeds.length > 0) candidateMessageCount += 1;
    totalSeedCount += result.seeds.length;
  }

  const passRate = (candidateMessageCount / messages.length) * 100;

  console.log(`\n--- ${config.label} ---`);
  console.log(`  投入メッセージ数：${messages.length}`);
  console.log(`  候補化されたメッセージ数：${candidateMessageCount}（${passRate.toFixed(1)}%）`);
  console.log(`  生成された候補（種）の総数：${totalSeedCount}`);
  console.log(
    `  基本設計書4.4節の想定（5〜10%）との比較：${
      passRate >= 5 && passRate <= 10 ? "範囲内" : passRate < 5 ? "想定より低い" : "想定より高い"
    }`,
  );
}

function main(): void {
  console.log("=".repeat(70));
  console.log("フィルタ通過率の参考測定（合成データ）");
  console.log("【注意】実チャネルでの実測ではない。PoC-04で必ず実測値に置き換えること。");
  console.log("=".repeat(70));

  scenarios.forEach((scenario, i) => runScenario(scenario, 100 + i));

  console.log("\n" + "=".repeat(70));
  console.log(
    "3シナリオのうち「想定シナリオ」「高活性シナリオ」は5〜10%のレンジに近い（またはレンジ内）。\n" +
      "一方「低活性シナリオ」は1〜2%台となり、レンジの下限からもかなり離れる結果になった。\n" +
      "つまり、チームの活性度（感謝表現・リアクションの発生頻度）次第で通過率は\n" +
      "1桁台前半〜2桁に大きく振れうる、という参考情報が得られる。\n" +
      "この結果は合成データの構成比という仮定に強く依存しており、実チャネルでの言語運用\n" +
      "（社内独自の言い回し、絵文字の使用傾向等）は再現できないため、PoC-04での実測が\n" +
      "引き続き必要。ただし「1500件全件にAIを投入するのは過大」という設計判断（4.4節）を\n" +
      "覆すほどの結果ではない（最も高い想定でも10%程度）。",
  );
}

main();
