/**
 * Teamsディープリンク生成のテスト（FR-405）。
 *
 * 【URL形式の出典】Microsoft Learn「Deep link to a Teams chat」（2026-03-26更新）
 * https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/deep-link-teams
 *
 * ここで最も重要なのは「必要な値が1つでも欠けたらリンクを作らない」ことである。
 * 推測値・固定値でURLを組み立てると、誤ったメッセージへ誘導し、管理者が事実確認を
 * 誤る（FR-405の目的そのものを損なう）。
 */
import { describe, it, expect } from "vitest";
import { buildTeamsMessageDeepLink } from "@/lib/teamsDeepLink";

const FULL = {
  tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  teamId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  channelId: "19:53c7e8263d804de0b35d7ee6d082fb00@thread.tacv2",
  messageId: "1648741500652",
  parentMessageId: "1648741500652",
};

describe("buildTeamsMessageDeepLink（FR-405）", () => {
  it("必要な値がすべて揃うとリンクを生成する", () => {
    const url = buildTeamsMessageDeepLink(FULL);
    expect(url).toBe(
      "https://teams.microsoft.com/l/message/" +
        "19%3A53c7e8263d804de0b35d7ee6d082fb00%40thread.tacv2/1648741500652" +
        "?tenantId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" +
        "&groupId=cccccccc-cccc-4ccc-8ccc-cccccccccccc" +
        "&parentMessageId=1648741500652",
    );
  });

  it("channelIdの ':' と '@' をURLエンコードする", () => {
    const url = buildTeamsMessageDeepLink(FULL)!;
    // エンコードされていないと、':' がスキーム区切りと誤解釈されてURLが壊れる。
    expect(url).toContain("19%3A");
    expect(url).toContain("%40thread.tacv2");
    expect(url).not.toContain("19:53c7");
  });

  it("返信由来の候補（parentMessageId ≠ messageId）でもリンクを生成する", () => {
    const url = buildTeamsMessageDeepLink({
      ...FULL,
      messageId: "1648741600000",
      parentMessageId: "1648741500652",
    })!;
    expect(url).toContain("/1648741600000?");
    expect(url).toContain("parentMessageId=1648741500652");
  });

  it("URLの形式はLearn記載のものに固定されている（ホスト・パスを推測で変えない）", () => {
    const url = buildTeamsMessageDeepLink(FULL)!;
    expect(url.startsWith("https://teams.microsoft.com/l/message/")).toBe(true);
  });

  // 必須値ごとに、欠けた場合はリンクを作らないことを確認する。
  for (const key of ["tenantId", "teamId", "channelId", "messageId", "parentMessageId"] as const) {
    it(`${key} が未設定ならリンクを生成しない`, () => {
      const params = { ...FULL, [key]: undefined };
      expect(buildTeamsMessageDeepLink(params)).toBeUndefined();
    });

    it(`${key} が空文字・空白のみならリンクを生成しない`, () => {
      expect(buildTeamsMessageDeepLink({ ...FULL, [key]: "" })).toBeUndefined();
      expect(buildTeamsMessageDeepLink({ ...FULL, [key]: "   " })).toBeUndefined();
    });
  }

  it("既存候補（parent_message_idがNULL）はリンクを生成しない", () => {
    // この列の追加以前に作成された10行はparent_message_idがNULLのため、
    // rowToRecordでundefinedになり、ここでリンクが作られない。
    expect(buildTeamsMessageDeepLink({ ...FULL, parentMessageId: undefined })).toBeUndefined();
  });
});
