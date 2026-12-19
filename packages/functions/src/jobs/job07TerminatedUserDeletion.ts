/**
 * JOB-07：退職者検知・削除。
 * 対応：基本設計書 JOB-07節、要件定義書 FR-608
 *
 * 【確定仕様】
 * - Entra IDでaccount_enabled=falseとなったユーザーを退職者として検知する
 * - 当該ユーザーがactor_user_idである候補のみを対象とする（counterpart側の退職は対象外。
 *   基本設計書に明記された理由：候補はactor本人の仕事上の気づき・振り返りを支援するための
 *   ものであり、counterpartの退職というactor本人にはコントロールできない事由によって
 *   actorの候補資産が失われる必要性は低いため）
 * - statusは変更しない。deletedAtのみ設定する（人間決定）
 * - 既にdeletedAtが設定済みの候補は対象から除外する（人間決定）
 *
 * 【意図的に実装していないもの】JOB-08（30日後の物理削除）、通知処理、
 * Azure Functions Trigger、本番実行配線——いずれも今回のスコープ外。
 */
import type { CandidateRepository } from "../repositories/candidateRepository";
import type { UserRepository } from "../repositories/userRepository";

export interface Job07FailedItem {
  userId: string;
  reason: string;
}

export interface Job07Result {
  deletedCandidateIds: number[];
  /** 処理に失敗した退職ユーザー単位。次回実行で再試行される（対象抽出条件が同じため） */
  failedItems: Job07FailedItem[];
}

export async function runJob07TerminatedUserDeletion(
  userRepository: UserRepository,
  candidateRepository: CandidateRepository,
  nowIso: string,
): Promise<Job07Result> {
  const disabledUserIds = await userRepository.findDisabledUserIds();
  const deletedCandidateIds: number[] = [];
  const failedItems: Job07FailedItem[] = [];

  for (const userId of disabledUserIds) {
    try {
      const ids = await candidateRepository.softDeleteByActorUserId(userId, nowIso);
      deletedCandidateIds.push(...ids);
    } catch (err: unknown) {
      // job05と同じ方針：1ユーザーの失敗でジョブ全体を止めない。失敗分は次回実行で
      // 自然に再試行される（対象抽出条件（account_enabled=false・deleted_at IS NULL）が
      // 同じため）。
      failedItems.push({
        userId,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { deletedCandidateIds, failedItems };
}
