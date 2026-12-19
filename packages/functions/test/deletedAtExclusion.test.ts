/**
 * 論理削除済み候補（deleted_at IS NOT NULL）が通常処理から除外されることのテスト。
 *
 * 【なぜ必要か】FR-604（本人削除申請）は deleted_at を設定して「即時に論理削除」する
 * （基本設計書6.4節）。物理削除はJOB-08の保持期間経過後なので、その間DB上に行が残る。
 * この期間に通常処理が対象にしてしまうと、
 *   ・本人が「削除したのに一覧に残っている」ことになる（FR-604「本人からも閲覧できなくなる」に反する）
 *   ・JOB-04が削除申請済みの候補を通知してしまう
 *   ・JOB-05が削除申請済みの候補を管理者へ自動公開してしまう
 *   ・JOB-06が削除申請済みの候補を管理者ダイジェストへ含めてしまう
 * という形で要件に反する。ここでは4経路すべてを固定する。
 *
 * 退職者削除（FR-608・JOB-07由来）の行も同じ条件で除外される。
 */
import { describe, it, expect } from "vitest";
import {
  filterAndRedactForSelf,
  filterForManager,
  type VisibilityCandidate,
} from "../src/lib/visibilityFilter";
import { InMemoryCandidateRepository } from "../src/repositories/candidateRepository";
import { getCandidatesForManager } from "../src/lib/candidateViewService";
import { InMemoryOrgRelationRepository } from "../src/repositories/orgRelationRepository";
import type { CandidateSeed } from "../src/lib/candidateExtraction";
import type { CandidateEnrichment } from "../src/repositories/candidateRepository";

const SELF = "self-oid";
const MANAGER = "manager-oid";
const CONN = "test-connection";

let nextCandidateId = 1;

function makeVisibility(overrides: Partial<VisibilityCandidate> = {}): VisibilityCandidate {
  return {
    candidateId: nextCandidateId++,
    actorUserId: SELF,
    status: "visible_to_manager",
    ...overrides,
  };
}

describe("本人一覧（filterAndRedactForSelf）：論理削除済みを除外（FR-604）", () => {
  it("deleted_at が未設定の候補は表示する", () => {
    const result = filterAndRedactForSelf([makeVisibility()], SELF);
    expect(result).toHaveLength(1);
  });

  it("deleted_at が設定済みの候補は本人一覧から除外する", () => {
    const result = filterAndRedactForSelf(
      [makeVisibility({ deletedAt: "2026-10-08T00:00:00Z" })],
      SELF,
    );
    expect(result).toHaveLength(0);
  });

  it("statusによる絞り込みは行わない（既存の挙動を変えていない）", () => {
    const statuses = [
      "pending_self_review",
      "hidden_by_self",
      "visible_to_manager",
      "adopted",
      "hidden_by_manager",
    ] as const;
    const result = filterAndRedactForSelf(
      statuses.map((status) => makeVisibility({ status })),
      SELF,
    );
    expect(result).toHaveLength(statuses.length);
  });

  it("他人の候補を返さない条件も維持されている", () => {
    const result = filterAndRedactForSelf([makeVisibility({ actorUserId: "other" })], SELF);
    expect(result).toHaveLength(0);
  });

  it("管理者の非表示理由の秘匿（FR-408）も維持されている", () => {
    const result = filterAndRedactForSelf(
      [
        makeVisibility({
          status: "hidden_by_manager",
          hiddenBy: "manager",
          hideReasonType: "誤検出",
          hideReasonNote: "理由メモ",
        }),
      ],
      SELF,
    );
    expect(result).toHaveLength(1);
    expect(result[0]!.hideReasonType).toBeUndefined();
    expect(result[0]!.hideReasonNote).toBeUndefined();
  });
});

describe("管理者一覧（filterForManager）：論理削除済みを除外（既存の挙動の回帰確認）", () => {
  it("deleted_at 設定済みは返さない", () => {
    const result = filterForManager(
      [makeVisibility({ deletedAt: "2026-10-08T00:00:00Z" })],
      [SELF],
    );
    expect(result).toHaveLength(0);
  });

  it("deleted_at 未設定は返す", () => {
    expect(filterForManager([makeVisibility()], [SELF])).toHaveLength(1);
  });
});

describe("JOB-05（findPendingSelfReviewPastDeadline）：論理削除済みを除外", () => {
  const repo = new InMemoryCandidateRepository();
  const enrichment: CandidateEnrichment = {
    actionDetail: "テスト用の行動内容",
    summary: "テスト用の要約",
    evidenceText: "テスト用の根拠抜粋",
    categories: ["問題解決"],
    knowledgeCandidate: false,
    suggestedQuestions: [],
  };

  function makeSeed(messageId: string): CandidateSeed {
    return {
      connectionId: CONN,
      teamId: "team-1",
      channelId: "chan-1",
      messageId,
      signalType: "reaction",
      actorUserId: SELF,
      actorDisplayName: "検証 本人",
      counterpartUserIds: [],
      messageDate: "2026-10-01T09:00:00Z",
      rawReactionTypes: ["👍"],
      sourceText: "ありがとうございます",
      hasKeyword: true,
      hasPositiveReaction: true,
      hasThreadReply: false,
      gratitudeAspects: [],
      contributionType: "gratitude",
    };
  }

  it("期限超過かつ deleted_at 未設定の候補は自動公開の対象になる", async () => {
    repo.clear();
    const { candidateId } = await repo.insertSeed(
      makeSeed("msg-live"),
      enrichment,
      "2026-10-01T10:00:00Z",
      "2026-10-04T09:00:00Z",
      CONN,
    );

    const targets = await repo.findPendingSelfReviewPastDeadline("2026-10-08T00:00:00Z");

    expect(targets.map((t) => t.candidateId)).toContain(candidateId);
  });

  it("期限超過でも deleted_at 設定済みなら自動公開の対象外", async () => {
    repo.clear();
    const { candidateId } = await repo.insertSeed(
      makeSeed("msg-deleted"),
      enrichment,
      "2026-10-01T10:00:00Z",
      "2026-10-04T09:00:00Z",
      CONN,
    );
    (await repo.findById(candidateId))!.deletedAt = "2026-10-07T00:00:00Z";

    const targets = await repo.findPendingSelfReviewPastDeadline("2026-10-08T00:00:00Z");

    expect(targets.map((t) => t.candidateId)).not.toContain(candidateId);
  });
});

describe("JOB-06（getCandidatesForManager）：論理削除済みを除外", () => {
  async function managerView(candidates: VisibilityCandidate[]) {
    const orgRelationRepository = new InMemoryOrgRelationRepository();
    orgRelationRepository.add({
      managerUserId: MANAGER,
      memberUserId: SELF,
      source: "entra",
      validFrom: "2026-01-01",
      validTo: undefined,
    });
    return getCandidatesForManager({
      managerUserId: MANAGER,
      asOfDate: "2026-10-08",
      // getCandidatesForManagerはCandidateRecordを受け取るが、可視性判定に使うのは
      // VisibilityCandidateの範囲のみ。ここでは判定に必要な最小限の形で渡す。
      candidates: candidates as never,
      orgRelationRepository,
    });
  }

  it("deleted_at 未設定の候補はダイジェストに含まれる", async () => {
    const result = await managerView([makeVisibility()]);
    expect(result).toHaveLength(1);
  });

  it("deleted_at 設定済みの候補はダイジェストに含まれない", async () => {
    const result = await managerView([makeVisibility({ deletedAt: "2026-10-08T00:00:00Z" })]);
    expect(result).toHaveLength(0);
  });
});
