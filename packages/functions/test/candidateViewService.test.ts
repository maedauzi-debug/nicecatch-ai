import { describe, it, expect } from "vitest";
import { getCandidatesForManager, getCandidatesForSelf } from "../src/lib/candidateViewService";
import {
  InMemoryOrgRelationRepository,
  type OrgRelation,
} from "../src/repositories/orgRelationRepository";
import type { CandidateRecord } from "../src/repositories/candidateRepository";

function makeCandidate(overrides: Partial<CandidateRecord> = {}): CandidateRecord {
  return {
    candidateId: 1,
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorUserId: "u1",
    actorDisplayName: "山田 太郎",
    counterpartUserIds: ["u2"],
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
    suggestedQuestions: [],
    selfUseFlag: false,
    status: "visible_to_manager",
    ...overrides,
  };
}

function rel(overrides: Partial<OrgRelation> = {}): OrgRelation {
  return {
    managerUserId: "mgr-1",
    memberUserId: "u1",
    source: "entra",
    validFrom: "2026-01-01",
    ...overrides,
  };
}

describe("getCandidatesForManager（FR-402の実行経路）", () => {
  it("配下メンバーの、管理者確認可の候補を返す", async () => {
    const orgRepo = new InMemoryOrgRelationRepository([rel({ memberUserId: "u1" })]);
    const candidates = [makeCandidate({ candidateId: 1, actorUserId: "u1" })];

    const result = await getCandidatesForManager({
      managerUserId: "mgr-1",
      asOfDate: "2026-08-01",
      candidates,
      orgRelationRepository: orgRepo,
    });

    expect(result.map((c) => c.candidateId)).toEqual([1]);
  });

  it("最重要：配下でないメンバーの候補は返さない（組織関係とアクセス制御の結合が機能している）", async () => {
    const orgRepo = new InMemoryOrgRelationRepository([rel({ memberUserId: "u1" })]);
    const candidates = [
      makeCandidate({ candidateId: 1, actorUserId: "u1" }), // 配下
      makeCandidate({ candidateId: 2, actorUserId: "u-other" }), // 配下でない
    ];

    const result = await getCandidatesForManager({
      managerUserId: "mgr-1",
      asOfDate: "2026-08-01",
      candidates,
      orgRelationRepository: orgRepo,
    });

    expect(result.map((c) => c.candidateId)).toEqual([1]);
  });

  it("最重要：配下メンバーであっても、本人確認中の候補は見えない（FR-402＋本人先行確認の複合）", async () => {
    const orgRepo = new InMemoryOrgRelationRepository([rel({ memberUserId: "u1" })]);
    const candidates = [
      makeCandidate({ candidateId: 1, actorUserId: "u1", status: "pending_self_review" }),
      makeCandidate({ candidateId: 2, actorUserId: "u1", status: "visible_to_manager" }),
    ];

    const result = await getCandidatesForManager({
      managerUserId: "mgr-1",
      asOfDate: "2026-08-01",
      candidates,
      orgRelationRepository: orgRepo,
    });

    expect(result.map((c) => c.candidateId)).toEqual([2]);
  });

  it("最重要：本人が非表示にした候補は、配下メンバーのものでも見えない", async () => {
    const orgRepo = new InMemoryOrgRelationRepository([rel({ memberUserId: "u1" })]);
    const candidates = [
      makeCandidate({ candidateId: 1, actorUserId: "u1", status: "hidden_by_self" }),
    ];

    const result = await getCandidatesForManager({
      managerUserId: "mgr-1",
      asOfDate: "2026-08-01",
      candidates,
      orgRelationRepository: orgRepo,
    });

    expect(result).toHaveLength(0);
  });

  it("配下が0人の管理者には何も返さない（管理者ロールがあっても配下がいなければ見えない）", async () => {
    const orgRepo = new InMemoryOrgRelationRepository([]);
    const candidates = [makeCandidate({ actorUserId: "u1" })];

    const result = await getCandidatesForManager({
      managerUserId: "mgr-no-members",
      asOfDate: "2026-08-01",
      candidates,
      orgRelationRepository: orgRepo,
    });

    expect(result).toHaveLength(0);
  });

  it("重要：異動により配下から外れたメンバーの候補は、異動後は見えなくなる", async () => {
    const orgRepo = new InMemoryOrgRelationRepository([
      rel({
        managerUserId: "mgr-old",
        memberUserId: "u1",
        validFrom: "2026-01-01",
        validTo: "2026-06-30",
      }),
      rel({ managerUserId: "mgr-new", memberUserId: "u1", validFrom: "2026-07-01" }),
    ]);
    const candidates = [makeCandidate({ candidateId: 1, actorUserId: "u1" })];

    const oldManagerView = await getCandidatesForManager({
      managerUserId: "mgr-old",
      asOfDate: "2026-08-01", // 異動後
      candidates,
      orgRelationRepository: orgRepo,
    });
    const newManagerView = await getCandidatesForManager({
      managerUserId: "mgr-new",
      asOfDate: "2026-08-01",
      candidates,
      orgRelationRepository: orgRepo,
    });

    expect(oldManagerView).toHaveLength(0);
    expect(newManagerView.map((c) => c.candidateId)).toEqual([1]);
  });
});

describe("getCandidatesForSelf", () => {
  it("自分が対象者の候補は、状態に関わらず見える", async () => {
    const candidates = [
      makeCandidate({ candidateId: 1, actorUserId: "u1", status: "pending_self_review" }),
      makeCandidate({ candidateId: 2, actorUserId: "u1", status: "hidden_by_self" }),
      makeCandidate({ candidateId: 3, actorUserId: "u-other", status: "visible_to_manager" }),
    ];

    const result = getCandidatesForSelf(candidates, "u1");
    expect(result.map((c) => c.candidateId).sort()).toEqual([1, 2]);
  });

  it("管理者が非表示にした理由は本人に見せない（FR-408）", () => {
    const candidates = [
      makeCandidate({
        candidateId: 1,
        actorUserId: "u1",
        status: "hidden_by_manager",
        hiddenBy: "manager",
        hideReasonType: "誤検出",
        hideReasonNote: "重複投稿のため",
      }),
    ];

    const result = getCandidatesForSelf(candidates, "u1");
    expect(result[0]?.hideReasonType).toBeUndefined();
    expect(result[0]?.hideReasonNote).toBeUndefined();
  });
});
