import { describe, it, expect } from "vitest";
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import { extractCandidateSeeds } from "../src/lib/candidateExtraction";

import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;
function baseMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "msg-1",
    createdDateTime: "2026-07-28T09:00:00Z",
    from: { user: { id: "poster-1", displayName: "佐藤" } },
    body: { content: "" },
    ...overrides,
  } as ChatMessage;
}

describe("extractCandidateSeeds — ①ポジティブリアクション経路", () => {
  it("likeリアクションが付いたメッセージから、投稿者を対象者とする候補を1件生成する", () => {
    const message = baseMessage({
      body: { content: "本日リリースします" } as ChatMessage["body"],
      reactions: [{ reactionType: "👍", user: { user: { id: "reactor-1" } } }],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(1);
    expect(seeds[0]?.signalType).toBe("reaction");
    expect(seeds[0]?.actorUserId).toBe("poster-1"); // 投稿者が対象者
    expect(seeds[0]?.counterpartUserIds).toEqual(["reactor-1"]); // リアクションした人が相手
  });

  it("複数人がリアクションした場合、相手は複数人になる", () => {
    const message = baseMessage({
      reactions: [
        { reactionType: "👍", user: { user: { id: "reactor-1" } } },
        { reactionType: "❤️", user: { user: { id: "reactor-2" } } },
      ],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds[0]?.counterpartUserIds.sort()).toEqual(["reactor-1", "reactor-2"]);
  });

  it("ネガティブリアクション（angry/sad）のみの場合は候補を生成しない", () => {
    const message = baseMessage({
      reactions: [{ reactionType: "angry", user: { user: { id: "reactor-1" } } }],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(0);
  });

  it("リアクションが1件もない場合は①経路の候補を生成しない", () => {
    const message = baseMessage({ reactions: [] });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(0);
  });
});

describe("extractCandidateSeeds — ②メンション付き感謝メッセージ経路", () => {
  it("感謝キーワード＋メンションで、メンションされた人を対象者とする候補を生成する", () => {
    const message = baseMessage({
      body: {
        content: "<at id='0'>田中</at>さん、確認ありがとうございます",
      } as ChatMessage["body"],
      mentions: [{ id: 0, mentioned: { user: { id: "mentioned-1", displayName: "田中" } } }],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(1);
    expect(seeds[0]?.signalType).toBe("mention");
    expect(seeds[0]?.actorUserId).toBe("mentioned-1"); // メンションされた人が対象者
    expect(seeds[0]?.counterpartUserIds).toEqual(["poster-1"]); // 投稿者が相手
  });

  it("重要：キーワードなしでメンションだけの場合は候補を生成しない", () => {
    const message = baseMessage({
      body: { content: "<at id='0'>田中</at>さん、明日の会議の件です" } as ChatMessage["body"],
      mentions: [{ id: 0, mentioned: { user: { id: "mentioned-1" } } }],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(0);
  });

  it("重要（FR-310の核心）：感謝キーワードがあってもメンションがない場合は候補を生成しない（氏名のみでの誤爆防止）", () => {
    const message = baseMessage({
      body: { content: "田中さんありがとうございます" } as ChatMessage["body"],
      mentions: [],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(0);
  });

  it("複数人にメンションした場合、メンション先ごとに別レコードを生成する", () => {
    const message = baseMessage({
      body: { content: "皆さんありがとうございます" } as ChatMessage["body"],
      mentions: [
        { id: 0, mentioned: { user: { id: "mentioned-1" } } },
        { id: 1, mentioned: { user: { id: "mentioned-2" } } },
      ],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(2);
    expect(seeds.map((s) => s.actorUserId).sort()).toEqual(["mentioned-1", "mentioned-2"]);
  });

  it("同一人物への複数メンションは1件に集約する（重複生成を防ぐ）", () => {
    const message = baseMessage({
      body: { content: "田中さんありがとうございます" } as ChatMessage["body"],
      mentions: [
        { id: 0, mentioned: { user: { id: "mentioned-1" } } },
        { id: 1, mentioned: { user: { id: "mentioned-1" } } }, // 同じ人に2回メンション
      ],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(1);
  });
});

describe("extractCandidateSeeds — 両経路が同時に成立するケース", () => {
  it("リアクションとメンション付き感謝の両方がある場合、2件生成される（重複キーは異なる）", () => {
    const message = baseMessage({
      body: { content: "<at id='0'>田中</at>さんありがとうございます" } as ChatMessage["body"],
      reactions: [{ reactionType: "👍", user: { user: { id: "reactor-1" } } }],
      mentions: [{ id: 0, mentioned: { user: { id: "mentioned-1" } } }],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(2);
    expect(seeds.find((s) => s.signalType === "reaction")?.actorUserId).toBe("poster-1");
    expect(seeds.find((s) => s.signalType === "mention")?.actorUserId).toBe("mentioned-1");
  });
});

describe("extractCandidateSeeds — 冪等キーの一意性（FR-106との整合）", () => {
  it("同一メッセージから生成された複数の候補は、messageId+actorUserId+signalTypeの組で必ず重複しない", () => {
    const message = baseMessage({
      body: { content: "皆さんありがとうございます" } as ChatMessage["body"],
      reactions: [{ reactionType: "👍", user: { user: { id: "reactor-1" } } }],
      mentions: [
        { id: 0, mentioned: { user: { id: "mentioned-1" } } },
        { id: 1, mentioned: { user: { id: "mentioned-2" } } },
      ],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    const keys = seeds.map((s) => `${s.messageId}:${s.actorUserId}:${s.signalType}`);
    expect(new Set(keys).size).toBe(keys.length); // 全キーがユニーク
  });
});

describe("extractCandidateSeeds — 異常系", () => {
  it("投稿者情報がないメッセージは無視する（Bot投稿等、前段のJOB-02フィルタで通常は除外される想定）", () => {
    const message = baseMessage({ from: undefined, reactions: [{ reactionType: "👍" }] });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(0);
  });

  it("メッセージIDがない場合は無視する", () => {
    const message = baseMessage({ id: undefined, reactions: [{ reactionType: "👍" }] });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(0);
  });
});

describe("extractCandidateSeeds — レビューで発見したバグの回帰テスト", () => {
  it("【回帰】自分の投稿に自分でリアクションしても、自分自身が相手として計上されない", () => {
    const message = baseMessage({
      reactions: [{ reactionType: "👍", user: { user: { id: "poster-1" } } }], // 投稿者自身がリアクション
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(0); // 自分だけのリアクションなら候補自体が生成されない
  });

  it("【回帰】自分でリアクション＋他人もリアクションした場合、相手は他人のみになる", () => {
    const message = baseMessage({
      reactions: [
        { reactionType: "👍", user: { user: { id: "poster-1" } } }, // 自分（除外されるべき）
        { reactionType: "👍", user: { user: { id: "reactor-1" } } }, // 他人（残るべき）
      ],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(1);
    expect(seeds[0]?.counterpartUserIds).toEqual(["reactor-1"]);
  });

  it("【回帰】自分を自分でメンションした場合は候補を生成しない", () => {
    const message = baseMessage({
      body: { content: "ありがとうございます" } as ChatMessage["body"],
      mentions: [{ id: 0, mentioned: { user: { id: "poster-1" } } }], // 投稿者自身をメンション
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(0);
  });

  it("【回帰】自分への自己メンション＋他人への正常なメンションが混在する場合、他人分のみ生成される", () => {
    const message = baseMessage({
      body: { content: "ありがとうございます" } as ChatMessage["body"],
      mentions: [
        { id: 0, mentioned: { user: { id: "poster-1" } } }, // 自分（除外されるべき）
        { id: 1, mentioned: { user: { id: "mentioned-1" } } }, // 他人（残るべき）
      ],
    });
    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds).toHaveLength(1);
    expect(seeds[0]?.actorUserId).toBe("mentioned-1");
  });
});

describe("extractCandidateSeeds — 返信内の感謝を信頼度シグナルに含める", () => {
  it("最重要：作業報告→返信でお礼、という最頻出パターンで3信号が揃う", () => {
    // 実際の職場では感謝の言葉は「返信」に書かれることが最も多い。
    // 親メッセージ本文だけを見ると、この最頻出パターンで感謝シグナルを取りこぼし、
    // 本物の貢献が信頼度high に届かず「高のみ表示」の初期運用で何も見えなくなる。
    const message = baseMessage({
      body: { content: "障害の原因を切り分けて復旧させました" } as ChatMessage["body"],
      reactions: [{ reactionType: "👍", user: { user: { id: "u-sato" } } }],
      replies: [
        {
          id: "reply-1",
          createdDateTime: "2026-08-01T10:00:00Z",
          from: { user: { id: "u-sato" } },
          body: { content: "本当に助かりました、ありがとうございます" },
        },
      ] as ChatMessage["replies"],
    });

    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    const reactionSeed = seeds.find((s) => s.signalType === "reaction");

    expect(reactionSeed?.hasKeyword).toBe(true); // 返信の感謝を拾えている
    expect(reactionSeed?.hasPositiveReaction).toBe(true);
    expect(reactionSeed?.hasThreadReply).toBe(true);
  });

  it("返信に感謝がなければhasKeywordはfalseのまま（ノイズを持ち上げない）", () => {
    const message = baseMessage({
      body: { content: "本日15時からメンテナンスです" } as ChatMessage["body"],
      reactions: [{ reactionType: "👍", user: { user: { id: "u-sato" } } }],
      replies: [
        {
          id: "reply-1",
          createdDateTime: "2026-08-01T10:00:00Z",
          from: { user: { id: "u-sato" } },
          body: { content: "了解しました" },
        },
      ] as ChatMessage["replies"],
    });

    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds[0]?.hasKeyword).toBe(false);
  });

  it("重要：返信に感謝があっても、親メッセージのメンション先は候補化しない", () => {
    // 「@田中さん 確認お願いします」という依頼に対し、別の人が
    // 「ありがとうございます」と返信した場合、田中さんが感謝されたとは限らない。
    // メンション経路は本文自体が感謝を述べている場合のみ成立させる。
    const message = baseMessage({
      body: { content: "<at id='0'>田中</at>さん 確認お願いします" } as ChatMessage["body"],
      mentions: [{ id: 0, mentioned: { user: { id: "u-tanaka" } } }],
      replies: [
        {
          id: "reply-1",
          createdDateTime: "2026-08-01T10:00:00Z",
          from: { user: { id: "u-sato" } },
          body: { content: "ありがとうございます" },
        },
      ] as ChatMessage["replies"],
    });

    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds.some((s) => s.signalType === "mention")).toBe(false);
  });

  it("本文自体に感謝がある場合は、従来どおりメンション経路が成立する", () => {
    const message = baseMessage({
      body: { content: "<at id='0'>田中</at>さん ありがとうございます" } as ChatMessage["body"],
      mentions: [{ id: 0, mentioned: { user: { id: "u-tanaka" } } }],
    });

    const seeds = extractCandidateSeeds(message, "team-1", "chan-1", CONN);
    expect(seeds.some((s) => s.signalType === "mention")).toBe(true);
  });
});
