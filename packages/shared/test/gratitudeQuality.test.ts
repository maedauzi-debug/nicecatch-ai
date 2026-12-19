import { describe, it, expect } from "vitest";
import { analyzeGratitudeQuality } from "../src/config/gratitudeQuality";

describe("analyzeGratitudeQuality — 効果への言及", () => {
  it("「おかげで」を含む感謝を効果ありと判定する", () => {
    const result = analyzeGratitudeQuality("おかげで原因が特定できました、ありがとう");
    expect(result.aspects).toContain("effect");
    expect(result.isSubstantive).toBe(true);
  });

  it("成果を示す表現を効果ありと判定する", () => {
    expect(analyzeGratitudeQuality("解決しました").aspects).toContain("effect");
    expect(analyzeGratitudeQuality("納期に間に合いました").aspects).toContain("effect");
    expect(analyzeGratitudeQuality("障害を防げました").aspects).toContain("effect");
  });
});

describe("analyzeGratitudeQuality — 負担への言及", () => {
  it("相手の労力に触れた感謝を負担ありと判定する", () => {
    expect(analyzeGratitudeQuality("お忙しい中ありがとうございます").aspects).toContain("effort");
    expect(analyzeGratitudeQuality("残業してまで対応いただき助かりました").aspects).toContain(
      "effort",
    );
    expect(analyzeGratitudeQuality("わざわざ確認いただきありがとうございます").aspects).toContain(
      "effort",
    );
  });
});

describe("analyzeGratitudeQuality — 学びへの言及", () => {
  it("学び・理解に触れた感謝を学びありと判定する", () => {
    expect(analyzeGratitudeQuality("教えていただいて理解できました").aspects).toContain("learning");
    expect(analyzeGratitudeQuality("勉強になりました").aspects).toContain("learning");
    expect(analyzeGratitudeQuality("とても参考になりました").aspects).toContain("learning");
  });
});

describe("analyzeGratitudeQuality — 救済への言及", () => {
  it("危機回避に触れた感謝を救済ありと判定する", () => {
    expect(analyzeGratitudeQuality("危なかったです、助かりました").aspects).toContain("rescue");
    expect(analyzeGratitudeQuality("気づかなかったので助かりました").aspects).toContain("rescue");
    expect(analyzeGratitudeQuality("ご指摘いただきありがとうございます").aspects).toContain(
      "rescue",
    );
  });
});

describe("analyzeGratitudeQuality — 儀礼的な感謝との区別", () => {
  it("重要：受領の挨拶は裏付けなしと判定する", () => {
    // 「資料ありがとうございます」は受け取っただけで、貢献の内容が語られていない
    const result = analyzeGratitudeQuality("資料ありがとうございます");
    expect(result.isSubstantive).toBe(false);
    expect(result.aspects).toHaveLength(0);
  });

  it("重要：定型の締めは裏付けなしと判定する", () => {
    const result = analyzeGratitudeQuality("お疲れ様です、ありがとうございました");
    expect(result.isSubstantive).toBe(false);
  });

  it("行為への言及だけでは裏付けなしと判定する", () => {
    // 「対応ありがとうございます」は何かはしてくれたが、何が起きたかは不明
    const result = analyzeGratitudeQuality("対応ありがとうございます");
    expect(result.isSubstantive).toBe(false);
  });
});

describe("analyzeGratitudeQuality — 複数観点", () => {
  it("複数の観点に該当する場合、すべて記録する", () => {
    const result = analyzeGratitudeQuality("お忙しい中ご指摘いただき、おかげで障害を防げました");
    expect(result.aspects.length).toBeGreaterThanOrEqual(2);
    expect(result.isSubstantive).toBe(true);
  });

  it("空文字でもエラーにならない", () => {
    const result = analyzeGratitudeQuality("");
    expect(result.isSubstantive).toBe(false);
  });
});
