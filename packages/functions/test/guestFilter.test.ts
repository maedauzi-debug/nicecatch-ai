import { describe, it, expect } from "vitest";
import { createGuestUserChecker, filterOutGuestInvolvement } from "../src/lib/guestFilter";
import type { CandidateSeed } from "../src/lib/candidateExtraction";

import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;
function makeSeed(overrides: Partial<CandidateSeed> = {}): CandidateSeed {
  return {
    connectionId: CONN,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorUserId: "u1",
    actorDisplayName: "山田 太郎",
    counterpartUserIds: ["u2"],
    messageDate: "2026-08-01T09:00:00Z",
    rawReactionTypes: ["like"],
    sourceText: "ありがとうございます",
    hasKeyword: true,
    hasPositiveReaction: true,
    hasThreadReply: false,
    gratitudeAspects: [],
    contributionType: "gratitude" as const,
    ...overrides,
  };
}

describe("createGuestUserChecker", () => {
  it("指定したユーザーIDはゲストと判定される", () => {
    const checker = createGuestUserChecker(["guest-1", "guest-2"]);
    expect(checker.isGuest("guest-1")).toBe(true);
  });

  it("指定していないユーザーIDはゲストと判定されない", () => {
    const checker = createGuestUserChecker(["guest-1"]);
    expect(checker.isGuest("u1")).toBe(false);
  });

  it("空リストならどのユーザーもゲストと判定されない", () => {
    const checker = createGuestUserChecker([]);
    expect(checker.isGuest("anyone")).toBe(false);
  });
});

describe("filterOutGuestInvolvement（FR-107）", () => {
  it("ゲストが一切関与しない候補はそのまま残る", () => {
    const checker = createGuestUserChecker(["guest-1"]);
    const seeds = [makeSeed({ actorUserId: "u1", counterpartUserIds: ["u2"] })];
    expect(filterOutGuestInvolvement(seeds, checker)).toHaveLength(1);
  });

  it("重要：actorがゲストの場合、候補全体が除外される（行動をした側）", () => {
    const checker = createGuestUserChecker(["guest-1"]);
    const seeds = [makeSeed({ actorUserId: "guest-1", counterpartUserIds: ["u2"] })];
    expect(filterOutGuestInvolvement(seeds, checker)).toHaveLength(0);
  });

  it("重要：counterpartがゲストの場合、候補全体が除外される（感謝をした側）", () => {
    const checker = createGuestUserChecker(["guest-1"]);
    const seeds = [makeSeed({ actorUserId: "u1", counterpartUserIds: ["guest-1"] })];
    expect(filterOutGuestInvolvement(seeds, checker)).toHaveLength(0);
  });

  it("複数counterpartのうち1人でもゲストなら、部分的に残さず候補全体を除外する", () => {
    const checker = createGuestUserChecker(["guest-1"]);
    const seeds = [makeSeed({ actorUserId: "u1", counterpartUserIds: ["u2", "guest-1", "u3"] })];
    expect(filterOutGuestInvolvement(seeds, checker)).toHaveLength(0);
  });

  it("複数候補のうち、ゲスト関与分だけが除外され、それ以外は残る", () => {
    const checker = createGuestUserChecker(["guest-1"]);
    const seeds = [
      makeSeed({ messageId: "msg-1", actorUserId: "u1", counterpartUserIds: ["u2"] }), // 残る
      makeSeed({ messageId: "msg-2", actorUserId: "guest-1", counterpartUserIds: ["u2"] }), // 除外
      makeSeed({ messageId: "msg-3", actorUserId: "u3", counterpartUserIds: ["u4"] }), // 残る
    ];
    const result = filterOutGuestInvolvement(seeds, checker);
    expect(result.map((s) => s.messageId).sort()).toEqual(["msg-1", "msg-3"]);
  });

  it("候補が0件でもエラーにならない", () => {
    const checker = createGuestUserChecker(["guest-1"]);
    expect(filterOutGuestInvolvement([], checker)).toEqual([]);
  });

  it("counterpartUserIdsが空配列でもエラーにならない", () => {
    const checker = createGuestUserChecker(["guest-1"]);
    const seeds = [makeSeed({ counterpartUserIds: [] })];
    expect(filterOutGuestInvolvement(seeds, checker)).toHaveLength(1);
  });
});
