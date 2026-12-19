import { describe, it, expect } from "vitest";
import { toCandidateApiResponse } from "../src/lib/candidateApiMapper";
import type { CandidateRecord } from "../src/repositories/candidateRepository";

function makeRecord(overrides: Partial<CandidateRecord> = {}): CandidateRecord {
  return {
    candidateId: 1,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorUserId: "u1",
    actorDisplayName: "山田 太郎",
    counterpartUserIds: ["u2", "u3"],
    messageDate: "2026-08-01T09:00:00Z",
    detectedAt: "2026-08-02T02:00:00Z",
    selfReviewDeadline: "2026-08-05T02:00:00Z",
    sourceText: "ありがとうございます",
    actionDetail: "テスト用の行動内容",
    summary: "テスト用の要約",
    evidenceText: "テスト用の根拠抜粋",
    categories: ["問題解決"],
    confidence: "high",
    knowledgeCandidate: false,
    suggestedQuestions: ["質問1"],
    selfUseFlag: false,
    status: "pending_self_review",
    ...overrides,
  };
}

describe("toCandidateApiResponse", () => {
  it("実在するフィールドを正しく変換する", () => {
    const record = makeRecord();
    const result = toCandidateApiResponse(record);

    expect(result.id).toBe(1);
    expect(result.source).toBe("teams");
    expect(result.teamId).toBe("team-1");
    expect(result.actorAadObjectId).toBe("u1");
    expect(result.actorDisplayName).toBe("山田 太郎");
    expect(result.summary).toBe("テスト用の要約");
    expect(result.status).toBe("pending_self_review");
    expect(result.selfUseFlag).toBe(false);
    expect(result.privacyLevel).toBe("manager_and_self");
  });

  it("重要：counterpartUserIdsを、実在するID配列のまま渡す（displayName解決はしない）", () => {
    const record = makeRecord({ counterpartUserIds: ["u2", "u3"] });
    const result = toCandidateApiResponse(record);

    expect(result.counterpartUserIds).toEqual(["u2", "u3"]);
  });

  it("counterpartUserIdsが空でも、空配列のまま渡す（推測で埋めない）", () => {
    const record = makeRecord({ counterpartUserIds: [] });
    const result = toCandidateApiResponse(record);

    expect(result.counterpartUserIds).toEqual([]);
  });

  it("重要：CandidateApiResponseにactorIsGuest・positiveWords・reactions・commentsを含まない", () => {
    const record = makeRecord();
    const result = toCandidateApiResponse(record);

    expect(result).not.toHaveProperty("actorIsGuest");
    expect(result).not.toHaveProperty("positiveWords");
    expect(result).not.toHaveProperty("reactions");
    expect(result).not.toHaveProperty("comments");
  });

  it("selfUseFlagがtrueの場合も正しく反映される", () => {
    const record = makeRecord({ selfUseFlag: true });
    const result = toCandidateApiResponse(record);

    expect(result.selfUseFlag).toBe(true);
  });

  it("hideReasonType・hideReasonNote・hiddenByが未設定の場合、undefinedのまま渡す", () => {
    const record = makeRecord();
    const result = toCandidateApiResponse(record);

    expect(result.hideReasonType).toBeUndefined();
    expect(result.hideReasonNote).toBeUndefined();
    expect(result.hiddenBy).toBeUndefined();
  });

  it("hideReasonType等が設定されている場合、そのまま変換される", () => {
    const record = makeRecord({
      status: "hidden_by_manager",
      hideReasonType: "誤検出",
      hideReasonNote: "テスト理由",
      hiddenBy: "manager",
    });
    const result = toCandidateApiResponse(record);

    expect(result.hideReasonType).toBe("誤検出");
    expect(result.hideReasonNote).toBe("テスト理由");
    expect(result.hiddenBy).toBe("manager");
  });

  it("deletedAtが未設定の場合、undefinedのまま渡す", () => {
    const record = makeRecord();
    const result = toCandidateApiResponse(record);

    expect(result.deletedAt).toBeUndefined();
  });
});
