/**
 * 本人操作（FR-606）で許可する遷移元statusの定義。
 *
 * 【なぜlib配下に置くか】同じ判定をAPI側（app/api/self/_shared.ts）と画面側
 * （app/self/SelfCandidateList.tsx）の両方で使う。API側の_shared.tsはnext/headersを
 * importするためクライアントコンポーネントからは読み込めない。判定条件を2箇所に
 * 書き写すと片方だけ直す事故が起きるため、サーバー・クライアント双方から読み込める
 * ここに1つだけ定義する（画面はボタンの表示可否、APIは実際の拒否に使う）。
 *
 * 【根拠】要件定義書FR-606本文は「この期間中に」と書くが、同書の意思決定表（項番1・9）は
 * 「期間経過後も本人はいつでも非表示にできる」と述べ、基本設計書2.3節の状態定義表も
 * visible_to_manager・adoptedの本人操作欄に「非表示」を挙げている。これらに従い、
 * 確認期間後・採用後も本人が非表示にできる範囲とする。
 *
 * hidden_by_managerを含めないのは、管理者が理由（FR-404で必須・FR-408で本人に非公開）を
 * 付けて非表示にした候補を本人操作で上書きすると、hide_reason_typeとstatusの整合が
 * 崩れるため。hidden_by_selfを含めないのは、既に本人が非表示にした状態であり、
 * 遷移させる対象がないため。
 */
import type { CandidateStatus } from "@nicecatch/shared";

/** FR-606：本人が「上司に共有しない」を操作できる遷移元のstatus */
export const SELF_HIDEABLE_STATUSES: readonly CandidateStatus[] = [
  "pending_self_review",
  "visible_to_manager",
  "adopted",
];

/** FR-606：本人が解除できる遷移元のstatus（基本設計書2.2節：hidden_by_selfからのみ） */
export const SELF_UNHIDEABLE_STATUSES: readonly CandidateStatus[] = ["hidden_by_self"];

export function isSelfHideable(status: CandidateStatus): boolean {
  return SELF_HIDEABLE_STATUSES.includes(status);
}

export function isSelfUnhideable(status: CandidateStatus): boolean {
  return SELF_UNHIDEABLE_STATUSES.includes(status);
}
