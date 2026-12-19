import { describe, it, expect } from "vitest";
import {
  filterAndRedactForSelf,
  filterForManager,
  countVisibleToManager,
  type VisibilityCandidate,
} from "../src/lib/visibilityFilter";

const sample: VisibilityCandidate[] = [
  { candidateId: 1, actorUserId: "u1", status: "pending_self_review" },
  { candidateId: 2, actorUserId: "u1", status: "hidden_by_self", hiddenBy: "self" },
  { candidateId: 3, actorUserId: "u1", status: "visible_to_manager" },
  {
    candidateId: 4,
    actorUserId: "u1",
    status: "hidden_by_manager",
    hiddenBy: "manager",
    hideReasonType: "誤検出",
    hideReasonNote: "これは重複投稿です",
  },
  { candidateId: 5, actorUserId: "u2", status: "adopted" }, // 別人の候補
];

describe("filterAndRedactForSelf", () => {
  it("自分が対象者の候補は、状態に関わらず全件見える（他人の候補は見えない）", () => {
    const result = filterAndRedactForSelf(sample, "u1");
    expect(result.map((c) => c.candidateId).sort()).toEqual([1, 2, 3, 4]);
    expect(result.some((c) => c.candidateId === 5)).toBe(false);
  });

  it("重要：管理者が非表示にした理由は、本人には見せない（行は見えるがフィールドは秘匿）", () => {
    const result = filterAndRedactForSelf(sample, "u1");
    const hiddenByManager = result.find((c) => c.candidateId === 4);
    expect(hiddenByManager).toBeDefined();
    expect(hiddenByManager?.hideReasonType).toBeUndefined();
    expect(hiddenByManager?.hideReasonNote).toBeUndefined();
  });
});

describe("filterForManager", () => {
  it("最重要：本人確認中(pending_self_review)の候補は管理者に一切見えない", () => {
    const result = filterForManager(sample, ["u1"]);
    expect(result.some((c) => c.candidateId === 1)).toBe(false);
  });

  it("最重要：本人が非表示にした候補(hidden_by_self)は管理者に一切見えない（存在ごと消える）", () => {
    const result = filterForManager(sample, ["u1"]);
    expect(result.some((c) => c.candidateId === 2)).toBe(false);
  });

  it("visible_to_manager・adopted・hidden_by_managerは管理者に見える", () => {
    const result = filterForManager(sample, ["u1"]);
    expect(result.map((c) => c.candidateId).sort()).toEqual([3, 4]);
  });

  it("配下メンバーでない人（managedUserIdsに含まれない）の候補は見えない", () => {
    const result = filterForManager(sample, ["u1"]);
    expect(result.some((c) => c.actorUserId === "u2")).toBe(false);
  });

  it("配下に複数メンバーがいる場合、全員分の可視候補を返す", () => {
    const result = filterForManager(sample, ["u1", "u2"]);
    expect(result.map((c) => c.candidateId).sort()).toEqual([3, 4, 5]);
  });

  it("configuredなmanagedUserIdsが空配列なら何も返さない", () => {
    const result = filterForManager(sample, []);
    expect(result).toHaveLength(0);
  });
});

describe("countVisibleToManager", () => {
  it("件数は、本人確認中・本人非表示を除いた件数と一致する（件数にも含めない、という要件の担保）", () => {
    const count = countVisibleToManager(sample, ["u1"]);
    expect(count).toBe(2); // candidateId 3, 4のみ
  });
});

describe("回帰防止：フィルタを一切通さなかった場合との差分確認", () => {
  it("生データには5件あるが、管理者フィルタを通すと2件になることを明示的に確認する", () => {
    // このテストは「フィルタを忘れて生データをそのまま返してしまう」実装ミスを
    // 検知するためのもの。将来、DBクエリ層を実装する際も、このテストと同じ
    // 期待値になっていることを確認すること。
    expect(sample).toHaveLength(5);
    expect(filterForManager(sample, ["u1", "u2"])).toHaveLength(3);
  });
});
