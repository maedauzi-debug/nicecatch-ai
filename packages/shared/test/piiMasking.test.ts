import { describe, it, expect } from "vitest";
import { maskPersonalInfo } from "../src/lib/piiMasking";

describe("maskPersonalInfo — マスキングすべきもの", () => {
  it("メールアドレスをマスキングする", () => {
    const { maskedText, maskedCount } = maskPersonalInfo(
      "連絡はtaro.yamada@example.comまでお願いします",
    );
    expect(maskedText).toBe("連絡は[メールアドレス]までお願いします");
    expect(maskedCount).toBe(1);
  });

  it("ハイフン区切りの携帯番号をマスキングする", () => {
    const { maskedText } = maskPersonalInfo("至急090-1234-5678に連絡ください");
    expect(maskedText).toContain("[電話番号]");
    expect(maskedText).not.toContain("090-1234-5678");
  });

  it("ハイフン区切りの固定電話をマスキングする", () => {
    const { maskedText } = maskPersonalInfo("03-1234-5678までお願いします");
    expect(maskedText).toContain("[電話番号]");
  });

  it("ハイフンなし11桁の携帯番号をマスキングする", () => {
    const { maskedText } = maskPersonalInfo("09012345678にかけました");
    expect(maskedText).toContain("[電話番号]");
  });

  it("括弧形式の市外局番をマスキングする", () => {
    const { maskedText } = maskPersonalInfo("03(1234)5678です");
    expect(maskedText).toContain("[電話番号]");
  });

  it("ラベル付きの社員番号をマスキングする（全角コロン）", () => {
    const { maskedText } = maskPersonalInfo("社員番号：E12345 の件です");
    expect(maskedText).toContain("[マスク]");
    expect(maskedText).not.toContain("E12345");
  });

  it("ラベル付きの社員番号をマスキングする（スペース区切り・数字のみ）", () => {
    const { maskedText } = maskPersonalInfo("社員番号 12345 で照会");
    expect(maskedText).not.toContain("12345");
  });

  it("社員ID・従業員番号など表記ゆれにも対応する", () => {
    expect(maskPersonalInfo("社員ID: A-9876 を確認").maskedText).not.toContain("A-9876");
    expect(maskPersonalInfo("従業員番号1234567について").maskedText).not.toContain("1234567");
  });

  it("複数種類の個人情報が混在していても全てマスキングする", () => {
    const { maskedText, maskedCount } = maskPersonalInfo(
      "山田です。090-1234-5678、taro@example.com、社員番号：12345です",
    );
    expect(maskedText).not.toContain("090-1234-5678");
    expect(maskedText).not.toContain("taro@example.com");
    expect(maskedText).not.toContain("12345");
    expect(maskedCount).toBe(3);
  });

  it("マスキング後もラベルは残り、何がマスクされたか分かる", () => {
    const { maskedText } = maskPersonalInfo("社員番号：E12345");
    expect(maskedText).toContain("社員番号");
  });
});

describe("maskPersonalInfo — 誤検出しないこと（業務文脈を壊さない）", () => {
  // 桁数だけで社員番号を判定する方式では、以下がすべて誤マスキングされていた。
  // 業務文脈が壊れるとAI分析の入力そのものが劣化するため、回帰テストとして固定する。

  it("件数の数字を社員番号と誤判定しない", () => {
    const { maskedText, maskedCount } = maskPersonalInfo("12345件のメッセージを処理しました");
    expect(maskedText).toBe("12345件のメッセージを処理しました");
    expect(maskedCount).toBe(0);
  });

  it("チケット番号（INC0012345等）を電話番号と誤判定しない", () => {
    const { maskedText, maskedCount } = maskPersonalInfo("チケット番号 INC0012345 を対応");
    expect(maskedText).toBe("チケット番号 INC0012345 を対応");
    expect(maskedCount).toBe(0);
  });

  it("金額を社員番号と誤判定しない", () => {
    const { maskedCount } = maskPersonalInfo("売上が1234567円になりました");
    expect(maskedCount).toBe(0);
  });

  it("PR番号・Issue番号を誤判定しない", () => {
    const { maskedCount } = maskPersonalInfo("PR #12345 をマージしました");
    expect(maskedCount).toBe(0);
  });

  it("エラーコードを誤判定しない", () => {
    const { maskedCount } = maskPersonalInfo("エラーコード 500123 が発生");
    expect(maskedCount).toBe(0);
  });

  it("日付・バージョン番号を誤判定しない", () => {
    expect(maskPersonalInfo("2026年8月5日に対応しました").maskedCount).toBe(0);
    expect(maskPersonalInfo("バージョン 1.2.3 をリリース").maskedCount).toBe(0);
  });

  it("個人情報を含まない通常の業務連絡は変化しない", () => {
    const { maskedText, maskedCount } =
      maskPersonalInfo("確認ありがとうございます。助かりました。");
    expect(maskedText).toBe("確認ありがとうございます。助かりました。");
    expect(maskedCount).toBe(0);
  });
});

describe("maskPersonalInfo — 既知の限界（意図的な割り切り）", () => {
  it("ラベルなしの裸の社員番号は見逃す（業務上の数値と区別できないため。PoC-07で要確認）", () => {
    // これは意図的な設計判断であり、バグではない。
    // 桁数だけで判定すると業務上の数値を軒並み誤マスキングしてしまうため、
    // 見逃しを許容している。詳細はpiiMasking.tsのコメントを参照。
    const { maskedCount } = maskPersonalInfo("E12345 の件です");
    expect(maskedCount).toBe(0);
  });
});
