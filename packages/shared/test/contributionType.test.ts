import { describe, it, expect } from "vitest";
import { classifyContributionType, CONTRIBUTION_TYPE_LABELS } from "../src/config/contributionType";

function input(overrides: Partial<Parameters<typeof classifyContributionType>[0]> = {}) {
  return {
    actorText: "",
    counterpartText: "",
    hasGratitude: false,
    counterpartIsSubordinate: false,
    ...overrides,
  };
}

describe("classifyContributionType — 感謝の優先", () => {
  it("感謝がある場合は他の条件より優先してgratitudeとする", () => {
    // 感謝は最も確実な貢献の証跡。他の型に振り分けると本人に分かりにくくなる
    const result = classifyContributionType(
      input({
        hasGratitude: true,
        actorText: "手順書にまとめました",
        counterpartText: "教えてください",
      }),
    );
    expect(result).toBe("gratitude");
  });
});

describe("classifyContributionType — 相談対応", () => {
  it("相手が質問し、対象者が答えている場合はconsultationとする", () => {
    const result = classifyContributionType(
      input({
        counterpartText: "この設計で悩んでいます、アドバイスもらえますか",
        actorText: "キャッシュを挟むとよいと思います",
      }),
    );
    expect(result).toBe("consultation");
  });

  it("重要：質問されただけで誰も答えていない場合はconsultationにしない", () => {
    // 質問が投げられただけでは貢献が発生していない
    const result = classifyContributionType(
      input({
        counterpartText: "この実装方法わかりますか",
        actorText: "",
      }),
    );
    expect(result).not.toBe("consultation");
  });

  it("最重要：部下から上司への相談はconsultationにしない（報告・職務との誤認防止）", () => {
    // 部下が上司に相談するのは当たり前であり、これを上司の貢献としてカウントすると
    // 上司ほど数値が上がる構造になってしまう
    const result = classifyContributionType(
      input({
        counterpartText: "この方針で進めてよいでしょうか、ご意見をいただけますか",
        actorText: "その方向でよいと思います",
        counterpartIsSubordinate: true,
      }),
    );
    expect(result).not.toBe("consultation");
  });

  it("上下関係が不明な場合（同僚間など）は相談として扱う", () => {
    const result = classifyContributionType(
      input({
        counterpartText: "困っています、教えてください",
        actorText: "手順としては、まず設定を確認してみてください",
        counterpartIsSubordinate: false,
      }),
    );
    expect(result).toBe("consultation");
  });
});

describe("classifyContributionType — レビュー・知識共有", () => {
  it("レビュー・指摘を示す発言はreviewとする", () => {
    expect(
      classifyContributionType(input({ actorText: "レビューしました。設定が抜けています" })),
    ).toBe("review");
    expect(classifyContributionType(input({ actorText: "誤字を指摘します" }))).toBe("review");
  });

  it("知識共有を示す発言はknowledgeとする", () => {
    expect(classifyContributionType(input({ actorText: "手順書にまとめました" }))).toBe(
      "knowledge",
    );
    expect(classifyContributionType(input({ actorText: "調べた結果を共有します" }))).toBe(
      "knowledge",
    );
  });
});

describe("classifyContributionType — その他", () => {
  it("いずれにも該当しない場合はotherとする", () => {
    expect(classifyContributionType(input({ actorText: "本日15時からメンテナンスです" }))).toBe(
      "other",
    );
  });

  it("空の入力でもエラーにならない", () => {
    expect(classifyContributionType(input())).toBe("other");
  });
});

describe("CONTRIBUTION_TYPE_LABELS", () => {
  it("すべてのタイプに日本語ラベルが定義されている", () => {
    const types = ["gratitude", "consultation", "review", "knowledge", "other"] as const;
    for (const t of types) {
      expect(CONTRIBUTION_TYPE_LABELS[t]).toBeTruthy();
    }
  });

  it("ラベルは評価的な語を含まない（要件定義書2節の制約）", () => {
    // 「優秀」「高評価」のような語を使うと評価ツールに見えてしまう
    for (const label of Object.values(CONTRIBUTION_TYPE_LABELS)) {
      expect(label).not.toMatch(/評価|優秀|ランク|点/);
    }
  });
});
