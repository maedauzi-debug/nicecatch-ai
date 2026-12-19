import { describe, it, expect } from "vitest";
import { createAccessScopeChecker, ChannelNotAllowedError } from "../src/lib/accessScope";

describe("createAccessScopeChecker.assertChannelAllowed", () => {
  it("許可リストに含まれるteamId+channelIdの組み合わせは通過する", () => {
    const checker = createAccessScopeChecker([{ teamId: "team-1", channelId: "chan-1" }]);
    expect(() => checker.assertChannelAllowed("team-1", "chan-1")).not.toThrow();
  });

  it("重要：許可リストにないteamId+channelIdは例外を投げる（テナント全体アクセスを防ぐ唯一の砦）", () => {
    const checker = createAccessScopeChecker([{ teamId: "team-1", channelId: "chan-1" }]);
    expect(() => checker.assertChannelAllowed("team-2", "chan-2")).toThrow(ChannelNotAllowedError);
  });

  it("teamIdは一致するがchannelIdが異なる場合は拒否する（チーム単位の粗い一致で誤って許可しない）", () => {
    const checker = createAccessScopeChecker([{ teamId: "team-1", channelId: "chan-1" }]);
    expect(() => checker.assertChannelAllowed("team-1", "chan-999")).toThrow(
      ChannelNotAllowedError,
    );
  });

  it("channelIdは一致するがteamIdが異なる場合も拒否する", () => {
    const checker = createAccessScopeChecker([{ teamId: "team-1", channelId: "chan-1" }]);
    expect(() => checker.assertChannelAllowed("team-999", "chan-1")).toThrow(
      ChannelNotAllowedError,
    );
  });

  it("許可リストが空の場合、どんな組み合わせも拒否する", () => {
    const checker = createAccessScopeChecker([]);
    expect(() => checker.assertChannelAllowed("team-1", "chan-1")).toThrow(ChannelNotAllowedError);
  });

  it("許可リストに複数エントリがある場合、いずれかに一致すれば通過する", () => {
    const checker = createAccessScopeChecker([
      { teamId: "team-1", channelId: "chan-1" },
      { teamId: "team-2", channelId: "chan-2" },
    ]);
    expect(() => checker.assertChannelAllowed("team-2", "chan-2")).not.toThrow();
  });

  it("エラーメッセージに指定したteamId・channelIdが含まれる（運用時の調査で役立つように）", () => {
    const checker = createAccessScopeChecker([]);
    try {
      checker.assertChannelAllowed("suspicious-team", "suspicious-chan");
      expect.unreachable("例外が投げられるはず");
    } catch (err) {
      expect(err).toBeInstanceOf(ChannelNotAllowedError);
      expect((err as Error).message).toContain("suspicious-team");
      expect((err as Error).message).toContain("suspicious-chan");
    }
  });
});

describe("createAccessScopeChecker.assertTeamAllowed", () => {
  it("許可リストに含まれるteamIdは通過する（チャネル未指定のチーム単位チェック）", () => {
    const checker = createAccessScopeChecker([{ teamId: "team-1", channelId: "chan-1" }]);
    expect(() => checker.assertTeamAllowed("team-1")).not.toThrow();
  });

  it("許可リストにないteamIdは例外を投げる", () => {
    const checker = createAccessScopeChecker([{ teamId: "team-1", channelId: "chan-1" }]);
    expect(() => checker.assertTeamAllowed("team-2")).toThrow(ChannelNotAllowedError);
  });

  it("同じteamIdに複数チャネルが登録されていても、チーム単位チェックは1回の一致で通過する", () => {
    const checker = createAccessScopeChecker([
      { teamId: "team-1", channelId: "chan-1" },
      { teamId: "team-1", channelId: "chan-2" },
    ]);
    expect(() => checker.assertTeamAllowed("team-1")).not.toThrow();
  });
});

describe("createAccessScopeChecker — 独立性の確認", () => {
  it("異なる許可リストで作った検証器は互いに影響しない（グローバル状態を持たない）", () => {
    const checkerA = createAccessScopeChecker([{ teamId: "team-a", channelId: "chan-a" }]);
    const checkerB = createAccessScopeChecker([{ teamId: "team-b", channelId: "chan-b" }]);

    expect(() => checkerA.assertChannelAllowed("team-a", "chan-a")).not.toThrow();
    expect(() => checkerA.assertChannelAllowed("team-b", "chan-b")).toThrow();
    expect(() => checkerB.assertChannelAllowed("team-b", "chan-b")).not.toThrow();
    expect(() => checkerB.assertChannelAllowed("team-a", "chan-a")).toThrow();
  });
});
