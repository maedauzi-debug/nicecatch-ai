import { describe, it, expect } from "vitest";
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import { isBotOrSystemMessage, filterOutBotAndSystemMessages } from "../src/lib/botFilter";

function makeMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "msg-1",
    createdDateTime: "2026-08-01T09:00:00Z",
    from: { user: { id: "u1", displayName: "山田 太郎" } },
    body: { content: "ありがとうございます", contentType: "text" },
    messageType: "message",
    ...overrides,
  } as ChatMessage;
}

describe("isBotOrSystemMessage（FR-104）", () => {
  it("通常の人間による投稿はfalse（除外しない）", () => {
    expect(isBotOrSystemMessage(makeMessage())).toBe(false);
  });

  it("重要：from.applicationがあるBot投稿はtrue（除外する）", () => {
    const message = makeMessage({
      from: { application: { id: "bot-1", displayName: "Workflow Bot" } },
    } as Partial<ChatMessage>);
    expect(isBotOrSystemMessage(message)).toBe(true);
  });

  it("重要：systemEventMessage（メンバー参加通知等）はtrue（除外する）", () => {
    const message = makeMessage({ messageType: "systemEventMessage" });
    expect(isBotOrSystemMessage(message)).toBe(true);
  });

  it("chatEventはtrue（除外する）", () => {
    const message = makeMessage({ messageType: "chatEvent" });
    expect(isBotOrSystemMessage(message)).toBe(true);
  });

  it("typingはtrue（除外する）", () => {
    const message = makeMessage({ messageType: "typing" });
    expect(isBotOrSystemMessage(message)).toBe(true);
  });

  it("messageTypeが未設定の場合はfalse（判定不能なものを一律除外して取りこぼさない）", () => {
    const message = makeMessage({ messageType: undefined });
    expect(isBotOrSystemMessage(message)).toBe(false);
  });

  it("userとapplicationが両方ある場合、applicationを優先してtrue（Bot経由の代理投稿を拾わない）", () => {
    const message = makeMessage({
      from: {
        user: { id: "u1", displayName: "山田 太郎" },
        application: { id: "bot-1", displayName: "Bot" },
      },
    } as Partial<ChatMessage>);
    expect(isBotOrSystemMessage(message)).toBe(true);
  });
});

describe("filterOutBotAndSystemMessages", () => {
  it("Bot・システムメッセージのみを除外し、人間の投稿は残す", () => {
    const messages = [
      makeMessage({ id: "human-1" }),
      makeMessage({ id: "bot-1", from: { application: { id: "app" } } } as Partial<ChatMessage>),
      makeMessage({ id: "system-1", messageType: "systemEventMessage" }),
      makeMessage({ id: "human-2" }),
    ];
    const result = filterOutBotAndSystemMessages(messages);
    expect(result.map((m) => m.id)).toEqual(["human-1", "human-2"]);
  });

  it("空配列でもエラーにならない", () => {
    expect(filterOutBotAndSystemMessages([])).toEqual([]);
  });
});
