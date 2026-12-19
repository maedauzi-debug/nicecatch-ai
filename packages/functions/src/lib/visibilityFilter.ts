/**
 * 候補の可視性フィルタ（FR-402・FR-408）。
 * 対応：要件定義書 FR-402, FR-408、基本設計書 2.3節（状態遷移）・6.1節の重要な設計判断
 *
 * このモジュールは、本ツールの中核となるプライバシー保証を実装する：
 *   - 本人確認中（pending_self_review）の候補は本人以外に見えない
 *   - 本人が非表示にした候補（hidden_by_self）は管理者に「存在すら」見えない
 *   - 管理者が非表示にした理由（hide_reason_*）は本人に見せない
 *
 * 行レベルのフィルタ（どの候補が見えるか）と、フィールドレベルの秘匙（見える候補の
 * どのフィールドが見えるか）を分けて実装する。片方だけでは不十分（例：行は見せて
 * よいがhideReasonフィールドだけ隠す、というケースがあるため）。
 */

export type CandidateStatus =
  "pending_self_review" | "hidden_by_self" | "visible_to_manager" | "adopted" | "hidden_by_manager";

export interface VisibilityCandidate {
  candidateId: number;
  actorUserId: string;
  status: CandidateStatus;
  hideReasonType?: string;
  hideReasonNote?: string;
  hiddenBy?: "self" | "manager";
  /**
   * 論理削除日時。
   *
   * 管理者向けフィルタ（filterForManager）でのみ除外条件として
   * 使用し、本人向け（filterAndRedactForSelf）には影響させなかった。理由は
   * 「本人の閲覧可否については当時の人間判断の対象外だったため、既存の挙動を変更しない」
   * という**スコープ上の判断**であり、「本人には論理削除済みの候補を見せるべき」という
   * 設計判断ではなかった。
   *
   * 本人向けフィルタでも除外するよう変更した。要件定義書FR-604が
   * 「削除はデータそのものを消去する操作であり、**本人からも閲覧できなくなる**」と
   * 定めており、削除申請（FR-604）を実装する以上、本人一覧に残っていては要件に反する。
   * 退職者削除（FR-608・JOB-07由来）の行についても、同じく本人からは見えなくなる。
   */
  deletedAt?: string;
}

/**
 * 本人向け：自分が対象者になっている候補を閲覧できる。
 * statusによる絞り込みは行わない（本人はpending_self_review・hidden_by_selfも見られる。
 * 基本設計書2.3節の状態定義表）。
 * ただし管理者が非表示にした理由（hideReasonType/hideReasonNote）は本人に見せない（FR-408）。
 *
 * 論理削除済み（deletedAt設定済み）の候補は除外する。
 * FR-604「削除はデータそのものを消去する操作であり、本人からも閲覧できなくなる」に従う。
 * 物理削除はJOB-08が保持期間経過後に行うため、DB上の行はそれまで残るが、
 * 画面・APIからは見えない状態にする。
 * statusの条件・actorUserIdの条件は変更していない（deletedAtの条件を追加しただけ）。
 */
export function filterAndRedactForSelf<T extends VisibilityCandidate>(
  candidates: readonly T[],
  selfUserId: string,
): T[] {
  return candidates
    .filter((c) => c.actorUserId === selfUserId && c.deletedAt === undefined)
    .map((c) => {
      if (c.hiddenBy === "manager") {
        // 理由フィールドを本人からは見えなくする（行自体は見せる）
        return { ...c, hideReasonType: undefined, hideReasonNote: undefined };
      }
      return c;
    });
}

/**
 * 管理者向け：配下メンバー（managedUserIdsで判定。FR-108の組織上下関係マスタに基づく）の候補のうち、
 * 本人確認中（pending_self_review）と本人が非表示にしたもの（hidden_by_self）は
 * 「存在自体」を返さない。件数集計にも含めてはならない。
 *
 * これがhidden_by_selfの候補に対する最も重要な保証：候補一覧のクエリ結果にすら
 * 含まれないため、「本人が何かを隠した」という事実自体を管理者に推測させない。
 *
 * 【deletedAt除外について（人間判断により確定）】論理削除済み
 * （deletedAt設定済み）の候補も、管理者には返さない。これはJOB-07・JOB-08により
 * 実際にdeletedAtが設定される候補が存在するようになったことを踏まえた決定であり、
 * 本人向け（filterAndRedactForSelf）には適用しない（本人の閲覧可否は今回の
 * 決定の対象外）。
 */
export function filterForManager<T extends VisibilityCandidate>(
  candidates: readonly T[],
  managedUserIds: readonly string[],
): T[] {
  const managedSet = new Set(managedUserIds);
  return candidates.filter(
    (c) =>
      managedSet.has(c.actorUserId) &&
      c.status !== "pending_self_review" &&
      c.status !== "hidden_by_self" &&
      c.deletedAt === undefined,
  );
}

/**
 * 未確認候補数などの集計も、必ずこの関数（またはfilterForManager）を経由した後の
 * 配列に対して行うこと。DBクエリを直接書く場合も、この関数と同じWHERE条件
 * （status NOT IN ('pending_self_review', 'hidden_by_self') AND actor_user_id IN (...)）
 * を必ず適用すること。
 */
export function countVisibleToManager<T extends VisibilityCandidate>(
  candidates: readonly T[],
  managedUserIds: readonly string[],
): number {
  return filterForManager(candidates, managedUserIds).length;
}
