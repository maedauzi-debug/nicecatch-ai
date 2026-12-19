/**
 * JOB-05：確認期間経過処理。
 * 対応：基本設計書 4.2節（JOB-05）、要件定義書 FR-606
 *
 * status=pending_self_review かつ self_review_deadline を過ぎた候補を
 * visible_to_managerへ遷移させる。hidden_by_selfの候補は対象外
 * （repository.findPendingSelfReviewPastDeadlineがstatus=pending_self_reviewのみを
 * 返す設計のため、本人が明示的に非表示にしたものは自然に除外される）。
 */
import type { CandidateRepository } from "../repositories/candidateRepository";

export interface Job05FailedItem {
  candidateId: number;
  reason: string;
}

export interface Job05Result {
  transitionedCandidateIds: number[];
  /** 状態遷移に失敗した候補。次回実行で再試行される（対象抽出条件が同じため） */
  failedItems: Job05FailedItem[];
}

export async function runJob05ExpireSelfReviewPeriod(
  repository: CandidateRepository,
  nowIso: string,
): Promise<Job05Result> {
  const targets = await repository.findPendingSelfReviewPastDeadline(nowIso);
  const transitionedCandidateIds: number[] = [];
  const failedItems: Job05FailedItem[] = [];

  for (const candidate of targets) {
    try {
      await repository.updateStatus(candidate.candidateId, "visible_to_manager");
      transitionedCandidateIds.push(candidate.candidateId);
    } catch (err: unknown) {
      // 1件の更新失敗でジョブ全体を止めると、確認期間が過ぎた他の候補も
      // 管理者に公開されないまま滞留し、1on1に間に合わなくなる。
      // 失敗分は次回実行で自然に再試行される（pending_self_reviewのまま残るため）。
      failedItems.push({
        candidateId: candidate.candidateId,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { transitionedCandidateIds, failedItems };
}
