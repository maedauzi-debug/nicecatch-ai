/**
 * parent_message_id の保存のテスト（FR-405）。
 *
 * 【検証したいこと】Teamsディープリンクが要求する parentMessageId を、
 * 推測ではなく実データ（JOB-02が走査しているルートメッセージのID）から保存できていること。
 * - 最上位メッセージ由来の候補：parentMessageId = 自身のmessageId
 * - 返信由来の候補：parentMessageId = ルートメッセージのID（返信自身のIDではない）
 * - 取得できない場合（呼び出し元が渡さない場合）：undefined のまま（推測で埋めない）
 */
import { describe, it, expect, beforeEach } from "vitest";
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import { extractSeeds } from "../src/jobs/job02ProcessMessages";
import { extractCandidateSeeds } from "../src/lib/candidateExtraction";
import { createGuestUserChecker } from "../src/lib/guestFilter";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";
import {
  InMemoryCandidateRepository,
  type CandidateEnrichment,
} from "../src/repositories/candidateRepository";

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

function run(messages: ChatMessage[]) {
  return extractSeeds({
    connectionId: CONN,
    messages,
    teamId: "team-1",
    channelId: "chan-1",
    guestChecker: createGuestUserChecker([]),
  });
}

describe("extractSeeds：parent_message_id の決定（FR-405）", () => {
  it("最上位メッセージ由来の候補は parentMessageId = 自身のmessageId", () => {
    const message = makeMessage({
      id: "msg-root",
      reactions: [{ reactionType: "👍", user: { user: { id: "u-tanaka", displayName: "田中" } } }],
    });

    const result = run([message]);

    expect(result.seeds).toHaveLength(1);
    expect(result.seeds[0]!.messageId).toBe("msg-root");
    expect(result.seeds[0]!.parentMessageId).toBe("msg-root");
  });

  it("返信由来の候補は parentMessageId = ルートメッセージのID（返信自身のIDではない）", () => {
    const message = makeMessage({
      id: "msg-root",
      body: { content: "障害の対応をお願いします", contentType: "text" },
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

    const result = run([message]);

    expect(result.seeds).toHaveLength(1);
    expect(result.seeds[0]!.messageId).toBe("msg-reply-1");
    expect(result.seeds[0]!.parentMessageId).toBe("msg-root");
  });

  it("メンション経路でも parentMessageId が設定される", () => {
    const message = makeMessage({
      id: "msg-mention-root",
      body: { content: "@田中 さん 対応ありがとうございます", contentType: "text" },
      mentions: [{ mentioned: { user: { id: "u-tanaka", displayName: "田中" } } }],
    } as Partial<ChatMessage>);

    const result = run([message]);

    expect(result.seeds).toHaveLength(1);
    expect(result.seeds[0]!.signalType).toBe("mention");
    expect(result.seeds[0]!.parentMessageId).toBe("msg-mention-root");
  });

  it("親メッセージIDを渡さずにextractCandidateSeedsを直接呼ぶと undefined のまま（推測で埋めない）", () => {
    const message = makeMessage({
      reactions: [{ reactionType: "👍", user: { user: { id: "u-tanaka", displayName: "田中" } } }],
    });

    // 第5引数を省略する（デモスクリプト・既存テストと同じ呼び方）。
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);

    expect(seeds).toHaveLength(1);
    expect(seeds[0]!.parentMessageId).toBeUndefined();
  });
});

describe("insertSeed：parent_message_id の永続化（FR-405）", () => {
  const repo = new InMemoryCandidateRepository();
  const enrichment: CandidateEnrichment = {
    actionDetail: "テスト用の行動内容",
    summary: "テスト用の要約",
    evidenceText: "テスト用の根拠抜粋",
    categories: ["問題解決"],
    knowledgeCandidate: false,
    suggestedQuestions: [],
  };

  beforeEach(() => repo.clear());

  it("seedのparentMessageIdがCandidateRecordへ引き継がれる", async () => {
    const message = makeMessage({
      id: "msg-root",
      reactions: [{ reactionType: "👍", user: { user: { id: "u-tanaka", displayName: "田中" } } }],
    });
    const seed = run([message]).seeds[0]!;

    const { candidateId } = await repo.insertSeed(
      seed,
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );

    const record = await repo.findById(candidateId);
    expect(record?.parentMessageId).toBe("msg-root");
  });

  it("parentMessageIdが未設定のseedは、レコードもundefined（DBにはNULLが入る）", async () => {
    const message = makeMessage({
      reactions: [{ reactionType: "👍", user: { user: { id: "u-tanaka", displayName: "田中" } } }],
    });
    const seed = extractCandidateSeeds(message, "team-1", "chan-1", CONN)[0]!;

    const { candidateId } = await repo.insertSeed(
      seed,
      enrichment,
      "2026-08-02T00:00:00Z",
      "2026-08-05T00:00:00Z",
      CONN,
    );

    const record = await repo.findById(candidateId);
    expect(record?.parentMessageId).toBeUndefined();
  });
});
