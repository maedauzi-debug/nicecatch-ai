import { describe, it, expect } from "vitest";
import { generateSyntheticMessages } from "../src/lib/syntheticDataGenerator";
import { extractSeeds } from "../src/jobs/job02ProcessMessages";
import { createGuestUserChecker } from "../src/lib/guestFilter";

import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;
describe("generateSyntheticMessages", () => {
  it("指定した件数のメッセージを生成する", () => {
    const messages = generateSyntheticMessages({
      totalMessages: 100,
      signalRatio: 0.1,
      reactionRatio: 0.5,
      seed: 1,
    });
    expect(messages).toHaveLength(100);
  });

  it("同じシードなら毎回同じ結果を再現する（テストの再現性のため）", () => {
    const a = generateSyntheticMessages({
      totalMessages: 50,
      signalRatio: 0.1,
      reactionRatio: 0.5,
      seed: 42,
    });
    const b = generateSyntheticMessages({
      totalMessages: 50,
      signalRatio: 0.1,
      reactionRatio: 0.5,
      seed: 42,
    });
    expect(a.map((m) => m.body?.content)).toEqual(b.map((m) => m.body?.content));
  });

  it("シードが異なれば異なる結果になる", () => {
    const a = generateSyntheticMessages({
      totalMessages: 50,
      signalRatio: 0.1,
      reactionRatio: 0.5,
      seed: 1,
    });
    const b = generateSyntheticMessages({
      totalMessages: 50,
      signalRatio: 0.1,
      reactionRatio: 0.5,
      seed: 2,
    });
    expect(a.map((m) => m.body?.content)).not.toEqual(b.map((m) => m.body?.content));
  });

  it("生成された全メッセージが投稿者・本文・日時を持つ（extractSeedsが処理できる最低条件）", () => {
    const messages = generateSyntheticMessages({
      totalMessages: 30,
      signalRatio: 0.1,
      reactionRatio: 0.5,
      seed: 5,
    });
    for (const m of messages) {
      expect(m.id).toBeTruthy();
      expect(m.from?.user?.id).toBeTruthy();
      expect(m.createdDateTime).toBeTruthy();
      expect(m.body?.content).toBeTruthy();
    }
  });
});

describe("generateSyntheticMessages × extractSeeds（フィルタ通過率の実測。基本設計書4.4節）", () => {
  it("大量データでのフィルタ通過率が、想定レンジ（5〜10%）に近いオーダーになる", () => {
    // 基本設計書4.4節の想定日次件数（1500件/日）に合わせる
    const messages = generateSyntheticMessages({
      totalMessages: 1500,
      signalRatio: 0.08, // 生成側の目標比率（実際の通過率はキーワード一致等でこれより変動する）
      reactionRatio: 0.6,
      seed: 100,
    });

    let candidateMessageCount = 0;
    for (const message of messages) {
      const result = extractSeeds({
        connectionId: CONN,
        messages: [message],
        teamId: "team-1",
        channelId: "chan-1",
        guestChecker: createGuestUserChecker([]),
      });
      if (result.seeds.length > 0) candidateMessageCount += 1;
    }

    const passRate = candidateMessageCount / messages.length;
    console.log(
      `[参考値] 合成データ${messages.length}件中、${candidateMessageCount}件が候補化（${(passRate * 100).toFixed(1)}%）`,
    );

    // 想定レンジ5〜10%そのものではなく、オーダーが極端に外れていないことだけを確認する
    // （合成データの構成比自体が仮定であり、これ自体をPoC-04の代わりにはしない）
    expect(passRate).toBeGreaterThan(0);
    expect(passRate).toBeLessThan(0.3); // 30%を超えたら生成テンプレート側を見直すべきという目安
  });
});
