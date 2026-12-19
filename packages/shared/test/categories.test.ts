import { describe, it, expect } from "vitest";
import {
  isValidCategory,
  areAllValidCategories,
  CONTRIBUTION_CATEGORIES,
} from "../src/config/categories";

describe("isValidCategory", () => {
  it("統制語彙に含まれるカテゴリはtrueを返す", () => {
    expect(isValidCategory("問題解決")).toBe(true);
    expect(isValidCategory("知識共有")).toBe(true);
  });

  it("統制語彙にない自由記述はfalseを返す（表記ゆれの検出）", () => {
    expect(isValidCategory("課題解決")).toBe(false); // "問題解決"の表記ゆれ
    expect(isValidCategory("トラブル対応")).toBe(false);
    expect(isValidCategory("")).toBe(false);
  });
});

describe("areAllValidCategories", () => {
  it("全カテゴリが統制語彙内なら true", () => {
    expect(areAllValidCategories(["問題解決", "迅速対応"])).toBe(true);
  });

  it("1つでも統制語彙外があれば false", () => {
    expect(areAllValidCategories(["問題解決", "課題解決"])).toBe(false);
  });

  it("空配列は false（少なくとも1つのカテゴリが必要）", () => {
    expect(areAllValidCategories([])).toBe(false);
  });
});

describe("CONTRIBUTION_CATEGORIES", () => {
  it("「その他」を含む（統制語彙に収まらないケースの逃げ道として必須）", () => {
    expect(CONTRIBUTION_CATEGORIES).toContain("その他");
  });

  it("重複がない", () => {
    expect(new Set(CONTRIBUTION_CATEGORIES).size).toBe(CONTRIBUTION_CATEGORIES.length);
  });
});
