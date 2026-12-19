import { describe, it, expect } from "vitest";
import { aggregateContributionInsight } from "../src/lib/contributionInsight";
import type { ContributionType } from "../src/config/contributionType";

describe("aggregateContributionInsight — 基本の集計", () => {
  it("タイプごとの件数を集計する", () => {
    const result = aggregateContributionInsight([
      "gratitude",
      "gratitude",
      "consultation",
      "review",
      "knowledge",
      "other",
    ]);

    expect(result.totalCount).toBe(6);
    const gratitude = result.breakdown.find((b) => b.type === "gratitude");
    expect(gratitude?.count).toBe(2);
  });

  it("該当がない型も0件として含める（表示の一貫性のため）", () => {
    const result = aggregateContributionInsight(["gratitude"]);
    expect(result.breakdown).toHaveLength(5);
    expect(result.breakdown.every((b) => typeof b.count === "number")).toBe(true);
  });

  it("0件でもエラーにならない", () => {
    const result = aggregateContributionInsight([]);
    expect(result.totalCount).toBe(0);
    expect(result.dominantType).toBeUndefined();
  });
});

describe("aggregateContributionInsight — 件数が少ない場合の配慮", () => {
  it("重要：件数が少ないときは割合を出さない（実態以上の差に見えるのを防ぐ）", () => {
    // 3件で1件が33%と表示されると、大きな傾向があるように誤解される
    const result = aggregateContributionInsight(["gratitude", "consultation", "review"]);
    expect(result.isSmallSample).toBe(true);
    expect(result.breakdown.every((b) => b.percentage === undefined)).toBe(true);
  });

  it("5件以上あれば割合を出す", () => {
    const types: ContributionType[] = [
      "gratitude",
      "gratitude",
      "consultation",
      "review",
      "knowledge",
    ];
    const result = aggregateContributionInsight(types);
    expect(result.isSmallSample).toBe(false);
    const gratitude = result.breakdown.find((b) => b.type === "gratitude");
    expect(gratitude?.percentage).toBe(40);
  });
});

describe("aggregateContributionInsight — 最多の型", () => {
  it("最も多い型を特定する（1on1での声かけ材料）", () => {
    const result = aggregateContributionInsight([
      "consultation",
      "consultation",
      "consultation",
      "gratitude",
    ]);
    expect(result.dominantType).toBe("consultation");
  });

  it("重要：同数が複数ある場合は最多を決めない（無理に傾向を作らない）", () => {
    const result = aggregateContributionInsight(["gratitude", "consultation"]);
    expect(result.dominantType).toBeUndefined();
  });

  it("0件の場合は最多を決めない", () => {
    expect(aggregateContributionInsight([]).dominantType).toBeUndefined();
  });
});

describe("aggregateContributionInsight — 前月比（自分の過去との比較のみ）", () => {
  it("前月より増えた型を特定する", () => {
    const current: ContributionType[] = ["consultation", "consultation", "gratitude"];
    const previous: ContributionType[] = ["consultation", "gratitude", "gratitude"];

    const result = aggregateContributionInsight(current, previous);
    expect(result.increasedTypes).toContain("consultation");
    expect(result.increasedTypes).not.toContain("gratitude");
  });

  it("前月データがない場合は増減を算出しない", () => {
    const result = aggregateContributionInsight(["gratitude"]);
    expect(result.increasedTypes).toEqual([]);
  });

  it("前月が0件でも正しく増加を検出する", () => {
    const result = aggregateContributionInsight(["consultation"], []);
    expect(result.increasedTypes).toContain("consultation");
  });
});
