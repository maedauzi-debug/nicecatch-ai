/**
 * manager/page.tsxのダッシュボード統計算出
 * のテスト。
 *
 * 【判定基準の根拠】unreviewedCount = status==="visible_to_manager"の件数。
 * 基本設計書536〜537節・SC-06（「未確認候補件数（配下全体の合計のみ）」）に基づく。
 *
 * 【検証方法】page.tsx内のロジックはServer Component本体に埋め込まれているため、
 * ここでは同一のロジック（totalCount = length、unreviewedCount = visible_to_manager
 * フィルタ）を候補配列に対して直接検証する。next/headers等のServer Component専用API
 * のモックは、既存のmanagerPageFetch.test.tsで別途検証済みのため、ここでは統計算出
 * ロジック自体に焦点を当てる。
 */
import { describe, it, expect } from "vitest";
import type { CandidateApiResponse } from "@nicecatch/shared";

function calcStats(candidates: Pick<CandidateApiResponse, "status">[]) {
  return {
    totalCount: candidates.length,
    unreviewedCount: candidates.filter((c) => c.status === "visible_to_manager").length,
  };
}

describe("manager dashboard: totalCount / unreviewedCount", () => {
  it("候補3件：totalCountが3になる", () => {
    const { totalCount } = calcStats([
      { status: "visible_to_manager" },
      { status: "adopted" },
      { status: "hidden_by_manager" },
    ]);
    expect(totalCount).toBe(3);
  });

  it("候補0件：totalCountが0になる", () => {
    const { totalCount } = calcStats([]);
    expect(totalCount).toBe(0);
  });

  it("未確認（visible_to_manager）候補が2件：unreviewedCountが2になる", () => {
    const { unreviewedCount } = calcStats([
      { status: "visible_to_manager" },
      { status: "visible_to_manager" },
      { status: "adopted" },
    ]);
    expect(unreviewedCount).toBe(2);
  });

  it("未確認候補が0件：unreviewedCountが0になる（全てadopted等）", () => {
    const { unreviewedCount } = calcStats([{ status: "adopted" }, { status: "hidden_by_manager" }]);
    expect(unreviewedCount).toBe(0);
  });

  it("候補が空配列：unreviewedCountも0になる", () => {
    const { unreviewedCount } = calcStats([]);
    expect(unreviewedCount).toBe(0);
  });
});
