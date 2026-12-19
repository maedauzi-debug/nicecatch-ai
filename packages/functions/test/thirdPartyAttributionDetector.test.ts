import { describe, it, expect } from "vitest";
import { detectThirdPartyAttribution } from "../src/lib/thirdPartyAttributionDetector";

describe("detectThirdPartyAttribution", () => {
  it("重要：T04（実API検証で発見された誤帰属）：「〜のおかげで」と完了表現が同一文の場合は第三者帰属のまま", () => {
    const result = detectThirdPartyAttribution(
      "佐藤さんのおかげで復旧しました。ありがとうございました。",
    );
    expect(result.isThirdPartyAttribution).toBe(true);
  });

  it("既存仕様の維持：投稿者自身の完了表現が別の文にある場合は上書きを認める", () => {
    const result = detectThirdPartyAttribution("設定を変更して解決しました。皆さんのおかげです。");
    expect(result.isThirdPartyAttribution).toBe(false);
  });

  it("「さんが+動詞」型は文法上曖昧さがなく、無条件で第三者帰属", () => {
    const result = detectThirdPartyAttribution("田中さんが対応してくれました。");
    expect(result.isThirdPartyAttribution).toBe(true);
  });

  it("投稿者自身の行動を示す表現（「私が」）があれば、第三者への言及があっても帰属を認める", () => {
    const result = detectThirdPartyAttribution(
      "田中さんに相談しましたが、最終的には私が修正しました。",
    );
    expect(result.isThirdPartyAttribution).toBe(false);
  });

  it("第三者からの伝聞・引用は投稿者への帰属を認めない", () => {
    const result = detectThirdPartyAttribution("田中さんから直してほしいと言われました。");
    expect(result.isThirdPartyAttribution).toBe(true);
  });

  it("第三者への言及がない通常の完了報告は帰属を認める", () => {
    const result = detectThirdPartyAttribution("設定ファイルを変更して解決しました。");
    expect(result.isThirdPartyAttribution).toBe(false);
  });

  it("空文字列は第三者帰属としない", () => {
    const result = detectThirdPartyAttribution("");
    expect(result.isThirdPartyAttribution).toBe(false);
  });

  it("「チームのおかげで」も同一文内に完了表現があれば第三者帰属のまま（T04と同型の集団版）", () => {
    const result = detectThirdPartyAttribution("チームのおかげで解決しました。");
    expect(result.isThirdPartyAttribution).toBe(true);
  });

  it("「のおかげで」の前に投稿者自身の完了表現がある場合は上書きを認める（文頭パターン）", () => {
    const result = detectThirdPartyAttribution("復旧しました。皆さんのおかげです。");
    expect(result.isThirdPartyAttribution).toBe(false);
  });
});
