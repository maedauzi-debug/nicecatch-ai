/**
 * JOB-08：データ削除（経路①・②・③）。
 * 対応：基本設計書 JOB-08節、要件定義書 FR-608、付録A項番12（人間判断により解消）
 *
 * 【確定仕様】
 * - 経路①（90日超過）：message_dateが現在時刻から90日以前、かつdeletedAt未設定の候補を
 *   物理削除する。statusは変更しない（変更対象の行自体が削除されるため）
 * - 経路③（退職者30日経過）：JOB-07が設定したdeletedAtが現在時刻から30日以前の候補を
 *   物理削除する
 * - 物理削除対象はT_CANDIDATEのみ。T_CANDIDATE_COMMENT・T_CANDIDATE_COUNTERPART・
 *   T_CANDIDATE_REACTIONは既存のON DELETE CASCADE制約によりDB側で自動削除される
 *。したがってアプリケーション側でトランザクションを
 *   新設する必要はない
 * - 経路②（FR-604本人削除申請）を実装した。
 *   deleted_reason = 'self_request' かつ deleted_at が現在時刻から暦日7日以前の候補を
 *   物理削除する。基本設計書6.4節の「即時に論理削除し、7営業日以内に物理削除」に対し、
 *   営業日計算（会社カレンダーのマスタ整備が必要）は実装せず暦日7日とする。暦日7日は
 *   7営業日より必ず短いため、要件の上限を満たす。
 *   なお本JOBは日次実行（02:20 JST）のため、申請から実際の削除までは最大で約8日になる
 *   （7日経過した瞬間ではなく、その後の最初の実行で削除されるため）。
 *
 * 【経路間の優先関係】
 * - 経路①は WHERE に deleted_at IS NULL を含むため、論理削除済み（本人申請・退職者とも）の
 *   行には当たらない。90日の保存期間超過と削除申請が競合することはない。
 * - 経路③は deleted_reason が NULL または 'terminated_user' の行だけを対象とする。
 *   deleted_reason が NULL の既存データは、従来どおり30日で削除される（既存データを
 *   UPDATEせずに従来の扱いを維持するため）。
 *
 * 【タイムゾーンについて】新しい仕様を追加しない方針のため、既存のdateUtil.
 * addCalendarDays（UTCベース、JST変換なし）をそのまま利用する。JOB内部・Repository
 * 内部で`new Date()`を生成しない（既存JOBと同じくnowIsoを呼び出し元から受け取る）。
 */
import { addCalendarDays } from "../lib/dateUtil";
import type { CandidateRepository } from "../repositories/candidateRepository";

export interface Job08FailedItem {
  route: "message_date_90days" | "self_request_7days" | "deleted_at_30days";
  reason: string;
}

export interface Job08Result {
  deletedCandidateIds: number[];
  /** ルート単位での失敗を記録する（job05・job07と同じ方針。次回実行で自然に再試行される） */
  failedItems: Job08FailedItem[];
}

export async function runJob08DataDeletion(
  candidateRepository: CandidateRepository,
  nowIso: string,
): Promise<Job08Result> {
  const ninetyDaysAgo = addCalendarDays(nowIso, -90);
  // 本人削除申請の保持期間。暦日7日（営業日計算は行わない）。
  const sevenDaysAgo = addCalendarDays(nowIso, -7);
  const thirtyDaysAgo = addCalendarDays(nowIso, -30);

  const deletedCandidateIds: number[] = [];
  const failedItems: Job08FailedItem[] = [];

  // 経路①：message_dateが90日以前、かつdeletedAt未設定
  try {
    const ids = await candidateRepository.deleteByMessageDateBefore(ninetyDaysAgo);
    deletedCandidateIds.push(...ids);
  } catch (err: unknown) {
    // job05・job07と同じ方針：1経路の失敗でジョブ全体を止めない。失敗分は次回実行で
    // 自然に再試行される（対象抽出条件が同じため）。
    failedItems.push({
      route: "message_date_90days",
      reason: err instanceof Error ? err.message : String(err),
    });
  }

  // 経路②：本人削除申請（deleted_reason = 'self_request'）が暦日7日以前
  try {
    const ids = await candidateRepository.deleteSelfRequestedBefore(sevenDaysAgo);
    deletedCandidateIds.push(...ids);
  } catch (err: unknown) {
    failedItems.push({
      route: "self_request_7days",
      reason: err instanceof Error ? err.message : String(err),
    });
  }

  // 経路③：deletedAtが30日以前（JOB-07由来。deleted_reasonがNULLの既存データを含む）
  try {
    const ids = await candidateRepository.deleteByDeletedAtBefore(thirtyDaysAgo);
    deletedCandidateIds.push(...ids);
  } catch (err: unknown) {
    failedItems.push({
      route: "deleted_at_30days",
      reason: err instanceof Error ? err.message : String(err),
    });
  }

  return { deletedCandidateIds, failedItems };
}
