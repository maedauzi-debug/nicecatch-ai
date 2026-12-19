import { describe, it, expect } from "vitest";
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import {
  extractPlainText,
  extractReactionTypes,
  filterMessagesByPeriod,
} from "../src/lib/teamsMessages";

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "1",
    createdDateTime: "2026-08-20T00:00:00.000Z",
    ...overrides,
  } as ChatMessage;
}

function msg(content: string): ChatMessage {
  return { body: { content } } as ChatMessage;
}

describe("extractPlainText — HTMLタグの除去", () => {
  it("基本的なタグを除去する", () => {
    expect(extractPlainText(msg("<p>ありがとうございます</p>"))).toBe("ありがとうございます");
  });

  it("メンションタグを除去し、表示名を残す", () => {
    expect(extractPlainText(msg("<at id='0'>山田</at>さん ありがとう"))).toBe(
      "山田さん ありがとう",
    );
  });

  it("ネストしたタグを除去する", () => {
    expect(extractPlainText(msg("<div><p><strong>重要</strong>な連絡</p></div>"))).toBe(
      "重要な連絡",
    );
  });

  it("本文がない場合は空文字を返す", () => {
    expect(extractPlainText({} as ChatMessage)).toBe("");
  });
});

describe("extractPlainText — 改行の保持", () => {
  it("重要：<br>タグを改行に変換する（行が繋がって誤読されるのを防ぐ）", () => {
    // 単純にタグを削除すると「1行目2行目」となり、AIが文の区切りを誤読する
    expect(extractPlainText(msg("1行目<br>2行目"))).toBe("1行目\n2行目");
  });

  it("リスト項目を改行で区切る", () => {
    expect(extractPlainText(msg("<ul><li>項目1</li><li>項目2</li></ul>"))).toBe("項目1\n項目2");
  });

  it("段落を改行で区切る", () => {
    expect(extractPlainText(msg("<p>1段落目</p><p>2段落目</p>"))).toBe("1段落目\n2段落目");
  });

  it("自己終端形式の<br />も改行に変換する", () => {
    expect(extractPlainText(msg("1行目<br />2行目"))).toBe("1行目\n2行目");
  });

  it("3行以上の連続した空行は2行にまとめる（無駄なトークン消費を避ける）", () => {
    const result = extractPlainText(msg("<p>A</p><p></p><p></p><p></p><p>B</p>"));
    expect(result).not.toMatch(/\n{3,}/);
  });
});

describe("extractPlainText — HTMLエンティティの復元", () => {
  it("重要：エンティティを元の文字に戻す（AIへ不自然な文字列を渡さない）", () => {
    expect(extractPlainText(msg("&lt;script&gt;"))).toBe("<script>");
    expect(extractPlainText(msg("&quot;引用&quot;"))).toBe('"引用"');
  });

  it("&amp;を正しく復元する", () => {
    expect(extractPlainText(msg("A &amp; B"))).toBe("A & B");
  });

  it("重要：二重エスケープを過剰に復元しない", () => {
    // 「&amp;lt;」は本来「&lt;」という文字列を表す。
    // &amp;を先に処理すると「<」まで復元してしまい、元の意味が変わる
    expect(extractPlainText(msg("&amp;lt;"))).toBe("&lt;");
  });

  it("&nbsp;を通常の空白に変換する", () => {
    expect(extractPlainText(msg("A&nbsp;B"))).toBe("A B");
  });
});

describe("extractReactionTypes", () => {
  it("リアクション種別の一覧を返す", () => {
    const message = {
      reactions: [{ reactionType: "👍" }, { reactionType: "❤️" }],
    } as ChatMessage;
    expect(extractReactionTypes(message)).toEqual(["👍", "❤️"]);
  });

  it("リアクションがない場合は空配列を返す", () => {
    expect(extractReactionTypes({} as ChatMessage)).toEqual([]);
  });

  it("reactionTypeが欠けている場合も落ちない", () => {
    const message = { reactions: [{}] } as ChatMessage;
    expect(extractReactionTypes(message)).toEqual(["(unknown)"]);
  });
});

describe("extractPlainText — 引用部分の除外", () => {
  it("最重要：引用された他人の発言を除外する", () => {
    // Teamsの「引用して返信」はblockquoteで表現される。これを残すと、
    // 引用された他人の感謝を、引用した本人の発言として誤って拾ってしまう
    const html =
      '<blockquote itemscope itemtype="http://schema.skype.com/Reply">' +
      "<strong>山田 太郎</strong><p>対応ありがとうございました</p></blockquote>" +
      "<p>承知しました</p>";
    const result = extractPlainText(msg(html));

    expect(result).not.toContain("ありがとう");
    expect(result).toContain("承知しました");
  });

  it("複数の引用があってもすべて除外する", () => {
    const html =
      "<blockquote><p>1つ目の引用</p></blockquote>" +
      "<p>自分の発言</p>" +
      "<blockquote><p>2つ目の引用</p></blockquote>";
    const result = extractPlainText(msg(html));

    expect(result).not.toContain("引用");
    expect(result).toContain("自分の発言");
  });

  it("引用内に改行やタグが含まれていても正しく除外する", () => {
    const html = "<blockquote><p>1行目</p><br><p>2行目</p></blockquote><p>本文です</p>";
    const result = extractPlainText(msg(html));

    expect(result).not.toContain("1行目");
    expect(result).not.toContain("2行目");
    expect(result).toContain("本文です");
  });

  it("引用がない通常のメッセージは影響を受けない", () => {
    expect(extractPlainText(msg("<p>対応ありがとうございます</p>"))).toBe(
      "対応ありがとうございます",
    );
  });

  it("引用だけで自分の発言がない場合は空になる", () => {
    const result = extractPlainText(msg("<blockquote><p>引用のみ</p></blockquote>"));
    expect(result.trim()).toBe("");
  });
});

describe("filterMessagesByPeriod（JOB-01の取得期間クライアント側絞り込み。人間判断により確定した仕様）", () => {
  const period = { start: "2026-08-19T00:00:00.000Z", end: "2026-08-20T00:00:00.000Z" };

  it("startと同時刻のメッセージは含む（半開区間の開始側）", () => {
    const result = filterMessagesByPeriod(
      [message({ id: "a", createdDateTime: "2026-08-19T00:00:00.000Z" })],
      period,
    );
    expect(result.map((m) => m.id)).toEqual(["a"]);
  });

  it("重要：endと同時刻のメッセージは含まない（半開区間の終了側）", () => {
    const result = filterMessagesByPeriod(
      [message({ id: "a", createdDateTime: "2026-08-20T00:00:00.000Z" })],
      period,
    );
    expect(result).toEqual([]);
  });

  it("start・endの範囲内のメッセージは含む", () => {
    const result = filterMessagesByPeriod(
      [message({ id: "a", createdDateTime: "2026-08-19T12:00:00.000Z" })],
      period,
    );
    expect(result.map((m) => m.id)).toEqual(["a"]);
  });

  it("startより前のメッセージは含まない", () => {
    const result = filterMessagesByPeriod(
      [message({ id: "a", createdDateTime: "2026-08-18T23:59:59.999Z" })],
      period,
    );
    expect(result).toEqual([]);
  });

  it("endより後のメッセージは含まない", () => {
    const result = filterMessagesByPeriod(
      [message({ id: "a", createdDateTime: "2026-08-20T00:00:00.001Z" })],
      period,
    );
    expect(result).toEqual([]);
  });

  it("createdDateTimeがないメッセージは対象外とする", () => {
    const result = filterMessagesByPeriod(
      [message({ id: "a", createdDateTime: undefined })],
      period,
    );
    expect(result).toEqual([]);
  });

  it("複数メッセージが混在する場合、範囲内のものだけが残る", () => {
    const result = filterMessagesByPeriod(
      [
        message({ id: "before", createdDateTime: "2026-08-18T00:00:00.000Z" }),
        message({ id: "in-range", createdDateTime: "2026-08-19T12:00:00.000Z" }),
        message({ id: "after", createdDateTime: "2026-08-21T00:00:00.000Z" }),
      ],
      period,
    );
    expect(result.map((m) => m.id)).toEqual(["in-range"]);
  });
});
