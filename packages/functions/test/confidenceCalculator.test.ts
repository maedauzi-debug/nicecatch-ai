import { describe, it, expect } from "vitest";
import { calculateConfidence } from "../src/lib/confidenceCalculator";

describe("calculateConfidence（基本設計書5.5節のルールを機械的に判定）", () => {
  it("3信号すべて揃う場合はhigh", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: true,
      sourceText: "障害の原因を切り分けて復旧させました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("high");
  });

  it("2信号揃う場合はmedium（キーワード＋リアクション）", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: false,
      sourceText: "障害の原因を切り分けて復旧させました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("medium");
  });

  it("2信号揃う場合はmedium（キーワード＋スレッド返信）", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: false,
      hasThreadReply: true,
      sourceText: "障害の原因を切り分けて復旧させました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("medium");
  });

  it("2信号揃う場合はmedium（リアクション＋スレッド返信）", () => {
    const result = calculateConfidence({
      hasKeyword: false,
      hasPositiveReaction: true,
      hasThreadReply: true,
      sourceText: "障害の原因を切り分けて復旧させました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("medium");
  });

  it("1信号のみの場合はlow（キーワードのみ）", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: false,
      hasThreadReply: false,
      sourceText: "障害の原因を切り分けて復旧させました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("low");
  });

  it("1信号のみの場合はlow（リアクションのみ、完了表現もなし）", () => {
    // 「今日は暑いですね」のような、完了表現を含まない雑談的な文であれば、
    // 無言リアクション対応（低信頼度の底上げ）の対象にもならず、純粋にlowのまま。
    // 「障害の原因を切り分けて復旧させました」のように完了表現を含む場合は、
    // 無言リアクション対応により意図的にmediumへ引き上げられる（別テストで検証）。
    const result = calculateConfidence({
      hasKeyword: false,
      hasPositiveReaction: true,
      hasThreadReply: false,
      sourceText: "今日は少し肌寒いですね",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("low");
  });

  it("重要：完了表現があれば無言リアクションでもmediumへ引き上げる（PoC-14・16で追加した仕様）", () => {
    // 「障害の原因を切り分けて復旧させました」に感謝の言葉なく👍だけが付いた場合、
    // 実測（PoC-14）でこの最頻出パターンが一切拾えていないことが判明したため、
    // 完了表現の有無を条件にmediumへ引き上げる仕様を追加した。
    const result = calculateConfidence({
      hasKeyword: false,
      hasPositiveReaction: true,
      hasThreadReply: false,
      sourceText: "障害の原因を切り分けて復旧させました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("medium");
  });

  it("0信号の場合もlowを返す（実運用では候補化されず呼ばれない想定だが、関数として安全に振る舞う）", () => {
    const result = calculateConfidence({
      hasKeyword: false,
      hasPositiveReaction: false,
      hasThreadReply: false,
      sourceText: "障害の原因を切り分けて復旧させました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("low");
  });
});

describe("calculateConfidence — 社交辞令の除外（精度向上）", () => {
  it("最重要：3信号が揃っていても、社交辞令ならhighにしない", () => {
    // 「お疲れ様です。ありがとうございました。」に肯定的リアクションと返信が付くと
    // 3信号が揃うが、これは貢献の報告ではない。実測で本物と同じhighになっていた。
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: true,
      sourceText: "お疲れ様です。ありがとうございました。",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("medium");
  });

  it("挨拶だけのメッセージはhighにしない", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: true,
      sourceText: "おはようございます。本日もよろしくお願いします",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).not.toBe("high");
  });

  it("事前のお礼（依頼）はhighにしない", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: true,
      sourceText: "確認お願いします。ありがとうございます",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).not.toBe("high");
  });

  it("本物の貢献報告は3信号が揃えばhighのまま", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: true,
      sourceText: "障害の原因を切り分けて復旧させました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("high");
  });

  it("完了報告に定型句が混ざっていてもhighのまま（誤除外しない）", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: true,
      sourceText: "お疲れ様です。デプロイが完了しました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("high");
  });

  it("社交辞令かつ信号が少ない場合はlowになる", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: false,
      sourceText: "承知しました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("low");
  });
});

describe("calculateConfidence — 感謝の質による引き上げ（要件定義書9.1.3節）", () => {
  it("重要：効果への言及がある感謝は、2信号でもhighに引き上げる", () => {
    // 「おかげで原因が特定できました」は行動の成果が語られており、
    // 1on1の対話材料として明確に価値が高い
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: false,
      sourceText: "原因を調査して報告しました",
      gratitudeAspects: ["effect"],
      signalType: "reaction" as const,
    });
    expect(result).toBe("high");
  });

  it("負担への言及がある感謝も引き上げる", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: false,
      sourceText: "休日にもかかわらず対応しました",
      gratitudeAspects: ["effort"],
      signalType: "reaction" as const,
    });
    expect(result).toBe("high");
  });

  it("1信号のみでも、裏付けがあればmediumに引き上げる", () => {
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: false,
      hasThreadReply: false,
      sourceText: "修正しました",
      gratitudeAspects: ["rescue"],
      signalType: "reaction" as const,
    });
    expect(result).toBe("medium");
  });

  it("重要：裏付けがなくても信頼度を下げない（引き上げのみ）", () => {
    // 感謝の表現は多様であり、列挙した語がなくても価値ある感謝は存在する。
    // 該当しないことを理由に下げると取りこぼしが増える
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: true,
      sourceText: "障害の原因を切り分けて復旧させました",
      gratitudeAspects: [],
      signalType: "reaction" as const,
    });
    expect(result).toBe("high");
  });

  it("社交辞令は、感謝の質による引き上げでもhighにならない", () => {
    // 減点（社交辞令）と加点（感謝の質）が両方効く場合、減点を優先する。
    // 「お疲れ様です。おかげさまで」のような定型句を高評価にしない
    const result = calculateConfidence({
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: true,
      sourceText: "お疲れ様です。ありがとうございました",
      gratitudeAspects: ["effect"],
      signalType: "reaction" as const,
    });
    expect(result).not.toBe("high");
  });
});
