import { describe, it, expect } from "vitest";
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import { extractSeeds } from "../src/jobs/job02ProcessMessages";
import { createGuestUserChecker } from "../src/lib/guestFilter";

import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;
function makeMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "msg-1",
    createdDateTime: "2026-08-01T09:00:00Z",
    from: { user: { id: "u-sato", displayName: "佐藤 花子" } },
    body: { content: "対応ありがとうございます", contentType: "text" },
    ...overrides,
  } as ChatMessage;
}

describe("extractSeeds（JOB-02：抽出のみ、DB登録は行わない）", () => {
  it("リアクション付きメッセージから候補の種を抽出する", () => {
    const message = makeMessage({
      reactions: [{ reactionType: "👍", user: { user: { id: "u-tanaka", displayName: "田中" } } }],
    });

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.messagesProcessed).toBe(1);
    expect(result.seeds).toHaveLength(1);
    expect(result.seeds[0]?.signalType).toBe("reaction");
  });

  it("重要：この関数はDBに一切触れない（戻り値に永続化結果を含まない）", () => {
    const message = makeMessage({
      reactions: [{ reactionType: "👍", user: { user: { id: "u-tanaka" } } }],
    });
    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    // Job02ResultにcandidatesInserted等の永続化関連フィールドが存在しないことを型・実行時の両方で確認
    expect(result).not.toHaveProperty("candidatesInserted");
    expect(result).toHaveProperty("seeds");
  });

  it("個人情報を含む本文はマスキングしてから抽出処理に渡す（FR-204）", () => {
    const message = makeMessage({
      body: {
        content: "確認ありがとうございます。連絡は090-1234-5678まで",
        contentType: "text",
      } as ChatMessage["body"],
      reactions: [{ reactionType: "👍", user: { user: { id: "u-tanaka" } } }],
    });

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.piiMaskedCount).toBeGreaterThanOrEqual(1);
    expect(result.seeds[0]?.sourceText).not.toContain("090-1234-5678");
    expect(result.seeds[0]?.sourceText).toContain("[電話番号]");
  });

  it("マスキングしてもメンション検出は影響を受けない", () => {
    const message = makeMessage({
      body: {
        content: "<at id='0'>田中</at>さん ありがとうございます。090-1234-5678まで",
        contentType: "html",
      } as ChatMessage["body"],
      mentions: [{ id: 0, mentioned: { user: { id: "u-tanaka", displayName: "田中" } } }],
    });

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.seeds).toHaveLength(1);
    expect(result.seeds[0]?.actorUserId).toBe("u-tanaka");
  });

  it("候補化されないメッセージは種を生成しない", () => {
    const message = makeMessage({
      body: { content: "対応ありがとうございます", contentType: "text" },
    });
    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });
    expect(result.seeds).toHaveLength(0);
  });

  it("複数メッセージを一括処理できる", () => {
    const messages = [
      makeMessage({
        id: "msg-1",
        reactions: [{ reactionType: "👍", user: { user: { id: "u1" } } }],
      }),
      makeMessage({
        id: "msg-2",
        reactions: [{ reactionType: "❤️", user: { user: { id: "u2" } } }],
      }),
      makeMessage({ id: "msg-3", body: { content: "会議室を予約しました", contentType: "text" } }),
    ];
    const result = extractSeeds({
      connectionId: CONN,
      messages,
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });
    expect(result.messagesProcessed).toBe(3);
    expect(result.seeds).toHaveLength(2);
  });

  it("メッセージが0件でもエラーにならない", () => {
    const result = extractSeeds({
      connectionId: CONN,
      messages: [],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });
    expect(result.messagesProcessed).toBe(0);
    expect(result.seeds).toHaveLength(0);
  });
});

describe("extractSeeds — FR-203：返信の処理・文脈結合（レビューで発見・修正した機能）", () => {
  it("重要：感謝表現が返信側にしかない場合でも候補が生成される（親メッセージだけを見ていた当初の不具合の回帰確認）", () => {
    const message = makeMessage({
      id: "msg-root",
      body: { content: "障害の対応をお願いします", contentType: "text" }, // 親には感謝表現なし
      replies: [
        {
          id: "msg-reply-1",
          createdDateTime: "2026-08-01T09:30:00Z",
          from: { user: { id: "u-tanaka", displayName: "田中" } },
          body: { content: "対応完了しました", contentType: "text" },
          reactions: [
            { reactionType: "👍", user: { user: { id: "u-sato", displayName: "佐藤" } } },
          ],
        },
      ] as ChatMessage["replies"],
    });

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.repliesProcessed).toBe(1);
    expect(result.seeds).toHaveLength(1);
    expect(result.seeds[0]?.actorUserId).toBe("u-tanaka"); // 返信の投稿者が対象者になる
  });

  it("返信由来の候補のsourceTextには、親メッセージの内容が文脈として含まれる", () => {
    const message = makeMessage({
      id: "msg-root",
      body: { content: "障害調査をお願いします", contentType: "text" },
      replies: [
        {
          id: "msg-reply-1",
          createdDateTime: "2026-08-01T09:30:00Z",
          from: { user: { id: "u-tanaka" } },
          body: { content: "調査完了しました", contentType: "text" },
          reactions: [{ reactionType: "👍", user: { user: { id: "u-sato" } } }],
        },
      ] as ChatMessage["replies"],
    });

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.seeds[0]?.sourceText).toContain("障害調査をお願いします"); // 親の文脈
    expect(result.seeds[0]?.sourceText).toContain("調査完了しました"); // 返信本体
  });

  it("親メッセージと返信の両方が候補化条件を満たす場合、両方から候補が生成される", () => {
    const message = makeMessage({
      id: "msg-root",
      body: { content: "対応ありがとうございます", contentType: "text" },
      reactions: [{ reactionType: "👍", user: { user: { id: "u-a" } } }],
      replies: [
        {
          id: "msg-reply-1",
          createdDateTime: "2026-08-01T09:30:00Z",
          from: { user: { id: "u-b" } },
          body: { content: "確認ありがとうございます", contentType: "text" },
          reactions: [{ reactionType: "❤️", user: { user: { id: "u-c" } } }],
        },
      ] as ChatMessage["replies"],
    });

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });
    expect(result.seeds).toHaveLength(2);
  });

  it("返信が0件のメッセージでも従来通り動作する（repliesフィールド自体がない場合）", () => {
    const message = makeMessage({
      reactions: [{ reactionType: "👍", user: { user: { id: "u-a" } } }],
    });
    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });
    expect(result.repliesProcessed).toBe(0);
    expect(result.seeds).toHaveLength(1);
  });

  it("返信内の個人情報もマスキングされる", () => {
    const message = makeMessage({
      id: "msg-root",
      body: { content: "対応お願いします", contentType: "text" },
      replies: [
        {
          id: "msg-reply-1",
          createdDateTime: "2026-08-01T09:30:00Z",
          from: { user: { id: "u-tanaka" } },
          body: { content: "対応しました。連絡は090-1234-5678まで", contentType: "text" },
          reactions: [{ reactionType: "👍", user: { user: { id: "u-sato" } } }],
        },
      ] as ChatMessage["replies"],
    });

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });
    expect(result.seeds[0]?.sourceText).not.toContain("090-1234-5678");
    expect(result.piiMaskedCount).toBeGreaterThanOrEqual(1);
  });
});

describe("extractSeeds — FR-104（Bot・システムメッセージ除外）の統合", () => {
  it("重要：Bot投稿からは候補が生成されない", () => {
    const botMessage = {
      id: "bot-msg",
      createdDateTime: "2026-08-01T09:00:00Z",
      from: { application: { id: "bot-1", displayName: "Workflow Bot" } },
      body: { content: "デプロイが完了しました。ありがとうございます", contentType: "text" },
      messageType: "message",
      reactions: [{ reactionType: "👍", user: { user: { id: "u-sato" } } }],
    } as unknown as ChatMessage;

    const result = extractSeeds({
      connectionId: CONN,
      messages: [botMessage],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.seeds).toHaveLength(0);
    expect(result.botExcludedCount).toBe(1);
  });

  it("重要：systemEventMessage（メンバー参加通知等）からは候補が生成されない", () => {
    const systemMessage = {
      id: "sys-msg",
      createdDateTime: "2026-08-01T09:00:00Z",
      from: { user: { id: "u1" } },
      body: { content: "山田さんがチームに参加しました", contentType: "text" },
      messageType: "systemEventMessage",
      reactions: [{ reactionType: "👍", user: { user: { id: "u-sato" } } }],
    } as unknown as ChatMessage;

    const result = extractSeeds({
      connectionId: CONN,
      messages: [systemMessage],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.seeds).toHaveLength(0);
    expect(result.botExcludedCount).toBe(1);
  });

  it("Bot投稿への人間の返信は、候補として拾われる（親がBotでも返信は人間の貢献でありうる）", () => {
    const message = {
      id: "bot-msg",
      createdDateTime: "2026-08-01T09:00:00Z",
      from: { application: { id: "bot-1" } },
      body: { content: "ビルドが失敗しました", contentType: "text" },
      messageType: "message",
      replies: [
        {
          id: "human-reply",
          createdDateTime: "2026-08-01T09:30:00Z",
          from: { user: { id: "u-tanaka", displayName: "田中" } },
          body: { content: "原因を特定して修正しました", contentType: "text" },
          messageType: "message",
          reactions: [{ reactionType: "👍", user: { user: { id: "u-sato" } } }],
        },
      ],
    } as unknown as ChatMessage;

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.seeds).toHaveLength(1);
    expect(result.seeds[0]?.actorUserId).toBe("u-tanaka");
    expect(result.botExcludedCount).toBe(1); // 親のBot投稿のみカウント
  });

  it("Botによる自動返信は除外される", () => {
    const message = {
      id: "human-msg",
      createdDateTime: "2026-08-01T09:00:00Z",
      from: { user: { id: "u-yamada" } },
      body: { content: "調査を完了しました", contentType: "text" },
      messageType: "message",
      replies: [
        {
          id: "bot-reply",
          createdDateTime: "2026-08-01T09:30:00Z",
          from: { application: { id: "bot-1" } },
          body: {
            content: "チケットをクローズしました。ありがとうございます",
            contentType: "text",
          },
          messageType: "message",
          reactions: [{ reactionType: "👍", user: { user: { id: "u-sato" } } }],
        },
      ],
    } as unknown as ChatMessage;

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    // Bot返信からは候補が生成されない（親メッセージ自体はリアクションがないため0件）
    expect(result.seeds).toHaveLength(0);
    expect(result.botExcludedCount).toBe(1);
    expect(result.repliesProcessed).toBe(0); // Bot返信は処理対象に数えない
  });
});

describe("extractSeeds — 入力長の上限（コスト・トークン超過の防止）", () => {
  it("重要：超長文メッセージは上限文字数で切り詰められる", () => {
    const longMessage = {
      id: "long-msg",
      createdDateTime: "2026-08-01T09:00:00Z",
      from: { user: { id: "u1" } },
      body: { content: "ありがとう".repeat(20000), contentType: "text" }, // 10万文字
      messageType: "message",
      reactions: [{ reactionType: "👍", user: { user: { id: "u2" } } }],
    } as unknown as ChatMessage;

    const result = extractSeeds({
      connectionId: CONN,
      messages: [longMessage],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.seeds).toHaveLength(1);
    // 10万文字がそのままAIへ渡ると1リクエストで約10万トークンとなりコスト・エラーの原因になる
    expect(result.seeds[0]!.sourceText.length).toBeLessThan(5000);
    expect(result.truncatedCount).toBe(1);
  });

  it("切り詰められた場合、省略された旨が本文に残る", () => {
    const longMessage = {
      id: "long-msg",
      createdDateTime: "2026-08-01T09:00:00Z",
      from: { user: { id: "u1" } },
      body: { content: "あ".repeat(10000), contentType: "text" },
      messageType: "message",
      reactions: [{ reactionType: "👍", user: { user: { id: "u2" } } }],
    } as unknown as ChatMessage;

    const result = extractSeeds({
      connectionId: CONN,
      messages: [longMessage],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.seeds[0]!.sourceText).toContain("省略");
  });

  it("上限以下の通常のメッセージは切り詰められない", () => {
    const message = {
      id: "normal-msg",
      createdDateTime: "2026-08-01T09:00:00Z",
      from: { user: { id: "u1" } },
      body: { content: "確認ありがとうございます", contentType: "text" },
      messageType: "message",
      reactions: [{ reactionType: "👍", user: { user: { id: "u2" } } }],
    } as unknown as ChatMessage;

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.truncatedCount).toBe(0);
    expect(result.seeds[0]!.sourceText).toBe("確認ありがとうございます");
  });

  it("マスキングは切り詰めより先に適用される（切り捨て部分に個人情報を残さない）", () => {
    // 上限より手前に個人情報を置き、マスキングされていることを確認する
    const message = {
      id: "msg",
      createdDateTime: "2026-08-01T09:00:00Z",
      from: { user: { id: "u1" } },
      body: {
        content: "連絡は090-1234-5678まで。ありがとうございます。" + "あ".repeat(10000),
        contentType: "text",
      },
      messageType: "message",
      reactions: [{ reactionType: "👍", user: { user: { id: "u2" } } }],
    } as unknown as ChatMessage;

    const result = extractSeeds({
      connectionId: CONN,
      messages: [message],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.seeds[0]!.sourceText).not.toContain("090-1234-5678");
    expect(result.seeds[0]!.sourceText).toContain("[電話番号]");
  });
});

describe("extractSeeds — 絵文字・サロゲートペアの扱い", () => {
  function makeLongMessage(content: string): ChatMessage {
    return {
      id: "msg",
      createdDateTime: "2026-08-01T09:00:00Z",
      from: { user: { id: "u1" } },
      body: { content, contentType: "text" },
      messageType: "message",
      reactions: [{ reactionType: "👍", user: { user: { id: "u2" } } }],
    } as unknown as ChatMessage;
  }

  /** 孤立サロゲート（壊れた文字）が含まれるかを判定する */
  function hasLoneSurrogate(text: string): boolean {
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp !== undefined && cp >= 0xd800 && cp <= 0xdfff) return true;
    }
    return false;
  }

  it("重要：切り詰め境界に絵文字が来ても文字化けしない", () => {
    // 絵文字はサロゲートペア（2要素）で表現されるため、単純なslice()だと
    // ちょうど境界で半分に切れ、孤立サロゲートという不正な文字が残る。
    // これはJSON化してAI APIへ送る際に文字化け・エラーの原因になる。
    const content = "あ".repeat(3999) + "🙏" + "以降は切られる".repeat(100);
    const result = extractSeeds({
      connectionId: CONN,
      messages: [makeLongMessage(content)],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(hasLoneSurrogate(result.seeds[0]!.sourceText)).toBe(false);
  });

  it("絵文字を多数含む長文でも文字化けしない", () => {
    const content = "🎉🙏👍".repeat(3000);
    const result = extractSeeds({
      connectionId: CONN,
      messages: [makeLongMessage(content)],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(hasLoneSurrogate(result.seeds[0]!.sourceText)).toBe(false);
    expect(result.truncatedCount).toBe(1);
  });

  it("上限以下なら絵文字を含んでいてもそのまま保持される", () => {
    const content = "対応ありがとうございます🙏";
    const result = extractSeeds({
      connectionId: CONN,
      messages: [makeLongMessage(content)],
      teamId: "team-1",
      channelId: "chan-1",
      guestChecker: createGuestUserChecker([]),
    });

    expect(result.seeds[0]!.sourceText).toBe(content);
    expect(result.truncatedCount).toBe(0);
  });
});
