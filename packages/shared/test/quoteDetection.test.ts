import { describe, it, expect } from "vitest";
import { detectQuotedContent } from "../src/config/quoteDetection";

describe("detectQuotedContent — 他媒体からの転記", () => {
  it("最重要：顧客メールの転記を検出する", () => {
    // 顧客からの感謝を社員の貢献として1on1に提示すると、
    // 本人が「自分がやったことではない」と困惑する
    const result = detectQuotedContent(
      "お客様からのメール：「迅速なご対応ありがとうございました。おかげで助かりました」",
    );
    expect(result.isQuoted).toBe(true);
  });

  it("議事録の転記を検出する", () => {
    expect(detectQuotedContent("議事録：山田さんへの感謝の声が多数ありました").isQuoted).toBe(true);
  });

  it("マニュアル・ドキュメントからの引用を検出する", () => {
    expect(
      detectQuotedContent("マニュアルより引用：『ご利用いただきありがとうございます』").isQuoted,
    ).toBe(true);
  });

  it("翻訳文の共有を検出する", () => {
    expect(detectQuotedContent("英語メールの訳：ありがとうございます、助かりました").isQuoted).toBe(
      true,
    );
  });
});

describe("detectQuotedContent — AI出力の貼り付け", () => {
  it("最重要：生成AIの応答の貼り付けを検出する", () => {
    // AIが生成した「ご質問ありがとうございます」を人間の感謝として拾うと、
    // 存在しない貢献が記録される
    const result = detectQuotedContent(
      "ChatGPTに聞いたらこう回答されました：「ご質問ありがとうございます。以下の手順で変更できます」",
    );
    expect(result.isQuoted).toBe(true);
  });

  it("Claude・Copilotへの言及も検出する", () => {
    expect(detectQuotedContent("Claudeの回答を貼ります。ありがとうございます").isQuoted).toBe(true);
    expect(detectQuotedContent("Copilotが提案してくれました。助かりました").isQuoted).toBe(true);
  });
});

describe("detectQuotedContent — 過去ログ・他チャネルの再掲", () => {
  it("最重要：過去ログの再掲を検出する（時期がずれた感謝を今月の貢献にしない）", () => {
    expect(
      detectQuotedContent("去年のスレッドですが参考まで→「対応ありがとうございます、助かりました」")
        .isQuoted,
    ).toBe(true);
  });

  it("他チャネルからの転記を検出する", () => {
    expect(
      detectQuotedContent(
        "別チャネルでこう言われてました：ありがとうございます、おかげで解決しました",
      ).isQuoted,
    ).toBe(true);
  });
});

describe("detectQuotedContent — 引用符の割合による判定", () => {
  it("本文の大半が引用符で囲まれている場合は転記とみなす", () => {
    const result = detectQuotedContent(
      "「本日はご対応いただきありがとうございました。おかげさまで無事に完了いたしました」",
    );
    expect(result.isQuoted).toBe(true);
    expect(result.reason).toBe("quote_ratio");
  });

  it("短い引用が一部に含まれるだけなら転記とみなさない", () => {
    // 「〜と言った」程度の短い引用は通常の会話の一部
    const result = detectQuotedContent(
      "調査した結果、設定ファイルの記述誤りが原因でした。修正して復旧を確認しています。ログにも「正常」と出ています",
    );
    expect(result.isQuoted).toBe(false);
  });
});

describe("detectQuotedContent — 本物の貢献を誤って除外しない", () => {
  // 業務では「メール」「顧客」といった語が日常的に使われる。
  // これらを含むだけで除外すると、正当な貢献を大量に取りこぼす

  it("顧客対応の報告は転記とみなさない", () => {
    expect(detectQuotedContent("お客様への回答を作成して送付しました").isQuoted).toBe(false);
  });

  it("メール対応の報告は転記とみなさない", () => {
    expect(detectQuotedContent("問い合わせメールに回答しました").isQuoted).toBe(false);
  });

  it("過去の知見を活かした対応は転記とみなさない", () => {
    expect(detectQuotedContent("以前の障害と同じ原因でした。設定を修正しました").isQuoted).toBe(
      false,
    );
  });

  it("ドキュメント整備の報告は転記とみなさない", () => {
    expect(detectQuotedContent("手順書を更新しました").isQuoted).toBe(false);
  });

  it("通常の障害対応報告は転記とみなさない", () => {
    expect(detectQuotedContent("障害の原因を切り分けて復旧させました").isQuoted).toBe(false);
  });

  it("空文字でもエラーにならない", () => {
    expect(detectQuotedContent("").isQuoted).toBe(false);
  });
});
