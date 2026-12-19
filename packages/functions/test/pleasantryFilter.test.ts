import { describe, it, expect } from "vitest";
import { isNonContributionMessage } from "../src/lib/pleasantryFilter";

describe("isNonContributionMessage — 貢献の報告ではないもの", () => {
  it("挨拶だけのメッセージを非貢献と判定する", () => {
    expect(isNonContributionMessage("おはようございます")).toBe(true);
    expect(isNonContributionMessage("お疲れ様です")).toBe(true);
  });

  it("定型の締め（お疲れ様＋お礼）を非貢献と判定する", () => {
    // 実測で、これが本物の貢献と同じ信頼度highに判定されていた
    expect(isNonContributionMessage("お疲れ様です。ありがとうございました。")).toBe(true);
  });

  it("依頼・お願いを非貢献と判定する（まだ何もしていない＝事前のお礼）", () => {
    expect(isNonContributionMessage("確認お願いします")).toBe(true);
    expect(isNonContributionMessage("ご確認ください")).toBe(true);
    expect(isNonContributionMessage("対応いただけますか")).toBe(true);
  });

  it("受諾の返事を非貢献と判定する", () => {
    expect(isNonContributionMessage("承知しました")).toBe(true);
    expect(isNonContributionMessage("了解しました")).toBe(true);
  });

  it("空文字・空白のみは非貢献と判定する", () => {
    expect(isNonContributionMessage("")).toBe(true);
    expect(isNonContributionMessage("   ")).toBe(true);
  });
});

describe("isNonContributionMessage — 貢献の報告として扱うもの", () => {
  it("完了を示す報告は貢献として扱う", () => {
    expect(isNonContributionMessage("障害の原因を切り分けて復旧させました")).toBe(false);
    expect(isNonContributionMessage("手順書を整理して共有しました")).toBe(false);
    expect(isNonContributionMessage("設定漏れを修正しました")).toBe(false);
  });

  it("重要：完了表現があれば、定型句が混ざっていても貢献として扱う", () => {
    // 「対応しました。引き続きよろしくお願いします」のように、
    // 報告と定型句が同居するのは自然な書き方であり、除外してはいけない
    expect(isNonContributionMessage("対応完了しました。引き続きよろしくお願いします")).toBe(false);
    expect(isNonContributionMessage("お疲れ様です。デプロイが完了しました")).toBe(false);
  });

  it("依頼表現があっても、完了表現があれば貢献として扱う", () => {
    expect(isNonContributionMessage("修正しました。ご確認ください")).toBe(false);
  });

  it("開発作業の報告を貢献として扱う", () => {
    expect(isNonContributionMessage("PRをマージしました")).toBe(false);
    expect(isNonContributionMessage("本番にリリースしました")).toBe(false);
    expect(isNonContributionMessage("ドキュメントを更新しました")).toBe(false);
  });
});

describe("isNonContributionMessage — 既知の限界", () => {
  it("皮肉・反語は機械的には判別できない（AI分析の責務）", () => {
    // 「また障害ですか、助かりますね」は文脈と語調の理解が必要。
    // キーワードでは判別できないため、ここではfalse（貢献扱い）を返す。
    // 除外はAI分析（JOB-03）のプロンプトで指示している。
    // 機械側で無理に判定すると、正当な貢献まで誤除外するリスクの方が大きい。
    expect(isNonContributionMessage("また障害ですか、助かりますね")).toBe(false);
  });
});

describe("isNonContributionMessage — 極端に短い相槌の除外", () => {
  it("相槌を非貢献と判定する", () => {
    // 「なるほど」にリアクションと感謝の返信が付くと3信号が揃ってhighになってしまう
    expect(isNonContributionMessage("なるほど")).toBe(true);
    expect(isNonContributionMessage("そうですね")).toBe(true);
  });

  it("極端に短い返事を非貢献と判定する", () => {
    expect(isNonContributionMessage("はい")).toBe(true);
    expect(isNonContributionMessage("了解")).toBe(true);
    expect(isNonContributionMessage("OK")).toBe(true);
  });

  it("絵文字だけのメッセージを非貢献と判定する", () => {
    expect(isNonContributionMessage("👍")).toBe(true);
  });

  it("重要：短くても具体的な動詞があれば貢献として扱う（長さだけで判定しない）", () => {
    // 「直しました」は5文字だが立派な貢献報告。長さだけで切ると誤除外になる。
    // 「完了」「対応済」のような曖昧な状態語は含まない（動詞自体が具体的な
    // 行動を示す語に限る。第2.5次PoC Phase2で「完了」等は別扱いに変更した）
    expect(isNonContributionMessage("直しました")).toBe(false);
    expect(isNonContributionMessage("修正しました")).toBe(false);
  });

  it("重要：曖昧な状態語（完了・対応済）のみでは、それ単独で十分な内容と扱わない", () => {
    // 「完了です」は4文字で、かつ「完了」自体が「何が完了したのか」を一切
    // 語らない。「チケット123を完了しました」（ID参照＋曖昧な状態語のみ）を
    // 誤って貢献報告として拾ってしまう不具合（第2.5次PoC Phase2で発見）を
    // 修正する過程で、この判定に一貫性を持たせた
    expect(isNonContributionMessage("完了です")).toBe(true);
    expect(isNonContributionMessage("チケット123を完了しました")).toBe(true);
  });

  it("曖昧な状態語でも、十分な文脈が伴えば貢献として扱う", () => {
    expect(isNonContributionMessage("脆弱性のあった認証トークンを更新し、対応完了しました")).toBe(
      false,
    );
  });

  it("9文字以上の内容のあるメッセージは長さを理由に除外しない", () => {
    expect(isNonContributionMessage("原因が判明しました")).toBe(false);
    expect(isNonContributionMessage("テスト環境で再現できました")).toBe(false);
  });
});
