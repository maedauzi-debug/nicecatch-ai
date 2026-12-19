import { describe, it, expect, afterEach } from "vitest";
import {
  containsKeyword,
  containsPositiveReaction,
  setExtractionConfig,
  resetExtractionConfig,
  getExtractionConfig,
} from "../src/config/keywords";

describe("キーワード・リアクション設定の実行時差し替え（汎用性）", () => {
  afterEach(() => {
    resetExtractionConfig(); // 他のテストに影響しないよう毎回リセットする
  });

  it("既定値では要件定義書9.1節の標準キーワードで判定される", () => {
    expect(containsKeyword("対応ありがとうございます")).toBe(true);
    expect(containsKeyword("会議室を予約しました")).toBe(false);
  });

  it("setExtractionConfigで独自のキーワードに差し替えられる（例：別のチーム独自の言い回し）", () => {
    setExtractionConfig({ keywordsJa: ["grazie", "サンキュー"] });

    expect(containsKeyword("サンキューです")).toBe(true);
    expect(containsKeyword("対応ありがとうございます")).toBe(false); // 差し替え後は既定値が使われない
  });

  it("一部のフィールドだけ差し替えても、他のフィールドは既定値のまま保たれる", () => {
    setExtractionConfig({ positiveReactions: ["laugh"] });

    // キーワードは既定値のまま
    expect(containsKeyword("対応ありがとうございます")).toBe(true);
    // リアクションは差し替えた値
    expect(containsPositiveReaction(["laugh"])).toBe(true);
    expect(containsPositiveReaction(["👍"])).toBe(false); // 既定の👍はもう対象外
  });

  it("既定値では実機reactionTypeの実測値（👍・❤️）のみpositiveと判定する（😆😠😮は対象外）", () => {
    expect(containsPositiveReaction(["👍"])).toBe(true);
    expect(containsPositiveReaction(["❤️"])).toBe(true);
    expect(containsPositiveReaction(["😆"])).toBe(false);
    expect(containsPositiveReaction(["😠"])).toBe(false);
    expect(containsPositiveReaction(["😮"])).toBe(false);
  });

  it("resetExtractionConfigで既定値に戻せる", () => {
    setExtractionConfig({ keywordsJa: ["独自ワード"] });
    expect(containsKeyword("対応ありがとうございます")).toBe(false);

    resetExtractionConfig();
    expect(containsKeyword("対応ありがとうございます")).toBe(true);
  });

  it("getExtractionConfigで現在の設定を確認できる（デバッグ・監査用）", () => {
    setExtractionConfig({ positiveReactions: ["heart", "laugh"] });
    const config = getExtractionConfig();
    expect(config.positiveReactions).toEqual(["heart", "laugh"]);
  });

  it("英語キーワードだけを別のセットに差し替えられる（多言語対応の実験的な使い方の例）", () => {
    setExtractionConfig({ keywordsEn: ["merci", "gracias"] });
    expect(containsKeyword("merci beaucoup")).toBe(true);
    expect(containsKeyword("thank you")).toBe(false);
  });
});

describe("containsKeyword — 日本語の表記ゆれ（実データで見逃していたケース）", () => {
  it("漢字表記の「有難う」を検出する", () => {
    expect(containsKeyword("有難うございます")).toBe(true);
  });

  it("カタカナ表記を検出する", () => {
    expect(containsKeyword("アリガトウゴザイマス")).toBe(true);
  });

  it("口語の「助かった」を検出する", () => {
    expect(containsKeyword("助かった、ありがと")).toBe(true);
  });

  it("ひらがな表記の「たすかりました」を検出する", () => {
    expect(containsKeyword("たすかりましたー")).toBe(true);
  });

  it("くだけた表記の「ありがと！」を検出する", () => {
    expect(containsKeyword("ありがと！")).toBe(true);
  });

  it("絵文字が混ざっていても検出する", () => {
    expect(containsKeyword("ありがとうございます🙏")).toBe(true);
  });

  it("全角スペースが入っていても検出する", () => {
    expect(containsKeyword("ありがとう　ございます")).toBe(true);
  });

  it("称賛表現（素晴らしい・お見事）を検出する", () => {
    expect(containsKeyword("対応が素晴らしいです")).toBe(true);
    expect(containsKeyword("お見事でした")).toBe(true);
  });

  it("対応への評価（迅速・分かりやすい）を検出する", () => {
    expect(containsKeyword("迅速な対応でした")).toBe(true);
    expect(containsKeyword("とても分かりやすいです")).toBe(true);
  });
});

describe("containsKeyword — 感謝でない業務連絡を誤検出しない", () => {
  const notThanks = [
    "明日の会議は10時からです",
    "デプロイが完了しました",
    "レビューをお願いします",
    "この仕様について確認したいです",
    "障害が発生しています",
    "資料を添付します",
    "承知しました",
    "対応中です",
    "早退します",
  ];

  for (const text of notThanks) {
    it(`「${text}」を感謝と誤判定しない`, () => {
      expect(containsKeyword(text)).toBe(false);
    });
  }
});

describe("containsKeyword — 既知の限界（意図的な割り切り）", () => {
  it("「感謝祭」のような無関係な語も部分一致で拾ってしまう", () => {
    // 日本語で単語境界を厳密に判定するには形態素解析が必要で、MVPの範囲に対して過大。
    // ただしキーワード一致だけでは候補にならず、リアクションまたはメンションが
    // 併存して初めて候補化されるため実害は限定的。この挙動を記録として固定する。
    expect(containsKeyword("感謝祭のイベント告知")).toBe(true);
  });

  it("半角カナは対象外（ビジネスチャットでの使用頻度が低いため）", () => {
    expect(containsKeyword("ｱﾘｶﾞﾄｳ")).toBe(false);
  });
});
