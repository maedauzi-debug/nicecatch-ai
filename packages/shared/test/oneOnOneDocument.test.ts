import { describe, it, expect } from "vitest";
import { generateOneOnOneMarkdown, type OneOnOneCandidateInput } from "../src/lib/oneOnOneDocument";

function candidate(
  id: number,
  messageDate: string,
  categories: string[],
  summary = "テストの要約",
): OneOnOneCandidateInput {
  return {
    candidateId: id,
    messageDate,
    categories,
    actorDisplayName: "山田 太郎",
    summary,
    actionDetail: "テストの行動詳細",
  };
}

describe("generateOneOnOneMarkdown — 基本の生成", () => {
  it("対象者名と作成日を含むタイトルを生成する", () => {
    const md = generateOneOnOneMarkdown([candidate(1, "2026-08-01T00:00:00Z", ["問題解決"])], {
      targetName: "山田 太郎",
      generatedAt: "2026-08-10T00:00:00Z",
    });
    expect(md).toContain("# 山田 太郎さんとの1on1メモ");
    expect(md).toContain("2026年8月10日");
  });

  it("評価目的でないことを明示する文言を含む", () => {
    const md = generateOneOnOneMarkdown([candidate(1, "2026-08-01T00:00:00Z", ["問題解決"])], {
      targetName: "山田 太郎",
    });
    expect(md).toContain("評価や順位付けを目的としたものではなく");
  });

  it("候補の要約とカテゴリを見出しに含める", () => {
    const md = generateOneOnOneMarkdown(
      [candidate(1, "2026-08-01T00:00:00Z", ["問題解決"], "障害対応を迅速に行った")],
      { targetName: "山田 太郎" },
    );
    expect(md).toContain("（問題解決）");
    expect(md).toContain("障害対応を迅速に行った");
  });

  it("候補が0件の場合は空である旨を表示する", () => {
    const md = generateOneOnOneMarkdown([], { targetName: "山田 太郎" });
    expect(md).toContain("見つかりませんでした");
  });
});

describe("generateOneOnOneMarkdown — FR-506：件数上限との連携", () => {
  it("最大件数を超える候補があっても上限件数までしか掲載しない", () => {
    const candidates = Array.from({ length: 10 }, (_, i) =>
      candidate(i, `2026-08-${10 - i}T00:00:00Z`, ["問題解決", "知識共有"][i % 2]!.split(",")),
    );
    const md = generateOneOnOneMarkdown(candidates, { targetName: "山田 太郎", maxCount: 5 });
    const headingCount = (md.match(/^## /gm) ?? []).length;
    expect(headingCount).toBe(5);
  });

  it("既定の掲載件数は5件", () => {
    const candidates = Array.from({ length: 8 }, (_, i) =>
      candidate(
        i,
        `2026-08-${20 - i}T00:00:00Z`,
        ["問題解決", "知識共有", "品質向上"][i % 3]!.split(","),
      ),
    );
    const md = generateOneOnOneMarkdown(candidates, { targetName: "山田 太郎" });
    const headingCount = (md.match(/^## /gm) ?? []).length;
    expect(headingCount).toBe(5);
  });

  it("新しい順に掲載される", () => {
    const candidates = [
      candidate(1, "2026-08-01T00:00:00Z", ["問題解決"], "古い方"),
      candidate(2, "2026-08-05T00:00:00Z", ["知識共有"], "新しい方"),
    ];
    const md = generateOneOnOneMarkdown(candidates, { targetName: "山田 太郎" });
    const newIndex = md.indexOf("新しい方");
    const oldIndex = md.indexOf("古い方");
    expect(newIndex).toBeLessThan(oldIndex);
    expect(newIndex).toBeGreaterThan(-1);
  });
});
