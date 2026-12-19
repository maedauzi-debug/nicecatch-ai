import { describe, it, expect } from "vitest";
import { detectQuotation } from "../src/config/quotationDetector";

describe("detectQuotation — 引用・転記として検出すべきもの", () => {
  it("顧客メールの転記を検出する", () => {
    // 顧客の感謝を転記者の貢献にしてしまうと、実際には感謝されていない人が対象者になる
    const result = detectQuotation("お客様からのメール：迅速なご対応ありがとうございました");
    expect(result.isQuoted).toBe(true);
  });

  it("他チャネル・他スレッドからの転記を検出する", () => {
    expect(detectQuotation("別チャネルでこう言われてました：ありがとうございます").isQuoted).toBe(
      true,
    );
    expect(detectQuotation("以前のスレッドですが、対応ありがとうございます").isQuoted).toBe(true);
  });

  it("過去ログの再掲を検出する", () => {
    expect(detectQuotation("去年の話ですが「対応ありがとうございます」").isQuoted).toBe(true);
    expect(detectQuotation("参考までに再掲します。ありがとうございました").isQuoted).toBe(true);
  });

  it("AI出力の貼り付けを検出する", () => {
    // AIの定型的な応答（「ご質問ありがとうございます」）を人の感謝として拾わない
    expect(detectQuotation("ChatGPTの回答です：ご質問ありがとうございます").isQuoted).toBe(true);
    expect(detectQuotation("AIに聞いたらこう返ってきました").isQuoted).toBe(true);
  });

  it("ドキュメントからの引用を検出する", () => {
    expect(detectQuotation("マニュアルには次のように記載があります").isQuoted).toBe(true);
    expect(detectQuotation("規定では以下のとおりです").isQuoted).toBe(true);
  });

  it("送付予定の文面共有を検出する", () => {
    expect(detectQuotation("送付予定の文面です。平素よりありがとうございます").isQuoted).toBe(true);
  });

  it("本文の半分以上が引用符で囲まれている場合を検出する", () => {
    const result = detectQuotation(
      "共有します「この度は迅速なご対応をいただき誠にありがとうございました」",
    );
    expect(result.isQuoted).toBe(true);
  });

  it("検出理由が記録される（運用時の調査用）", () => {
    const result = detectQuotation("お客様から感謝の言葉をいただきました");
    expect(result.reason).toBeTruthy();
  });
});

describe("detectQuotation — 誤検出してはいけないもの（自分の行動報告）", () => {
  it("最重要：ドキュメント名を含む自分の行動報告を引用と誤判定しない", () => {
    // 「マニュアル」という単語だけで除外すると、
    // 「マニュアルを最新版に更新しました」という立派な貢献が消える。
    // 実測でこの誤除外が発生したため、出典を示す助詞が続く形に限定した
    expect(detectQuotation("マニュアルを最新版に更新しました").isQuoted).toBe(false);
    expect(detectQuotation("手順書を整理して共有しました").isQuoted).toBe(false);
    expect(detectQuotation("ドキュメントに追記しておきました").isQuoted).toBe(false);
  });

  it("顧客対応そのものの報告を引用と誤判定しない", () => {
    expect(detectQuotation("お客様の問い合わせに対応し、設定を修正しました").isQuoted).toBe(false);
  });

  it("通常の障害対応報告を引用と誤判定しない", () => {
    expect(detectQuotation("障害の原因を切り分けて復旧させました").isQuoted).toBe(false);
  });

  it("短い強調のカギ括弧は引用と判定しない", () => {
    // 「重要」のような短い強調は通常の書き方であり、転記ではない
    expect(detectQuotation("この設定は「重要」なので注意してください").isQuoted).toBe(false);
  });

  it("空文字は引用と判定しない", () => {
    expect(detectQuotation("").isQuoted).toBe(false);
    expect(detectQuotation("   ").isQuoted).toBe(false);
  });
});
