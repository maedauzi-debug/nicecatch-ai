/**
 * POST /api/self/candidates/[id]/delete-request
 * 本人によるデータ削除申請（FR-604。優先度「必須」）。
 *
 * 【状態モデル（既存設計をそのまま維持する）】
 * 基本設計書6.4節：「本人による削除申請（FR-604）：即時に論理削除し、7営業日以内に
 * 物理削除／画面操作＋JOB-08」。したがってこのAPIは deleted_at を設定する（＝即時の
 * 論理削除）までを行い、物理削除はJOB-08の経路②（deleted_reason='self_request' かつ
 * deleted_at が暦日7日以前）が行う。状態モデルは変更していない。
 *
 * 【許可する状態遷移】
 *   deleted_at IS NULL → deleted_at = <サーバー時刻>, deleted_reason = 'self_request'
 * これ以外の遷移は行わない。statusは変更しない（JOB-07の論理削除と同じ方針＝
 * 人間決定）。deleted_at を NULL へ戻す遷移はこのAPIにもコード全体にも
 * 存在しない（packages/web/test/deletedAtNoRevive.test.ts で静的に固定）。
 *
 * 【削除申請できる状態】基本設計書2.2節の注記「※ いずれの状態からも、本人による削除申請で
 * 物理削除へ遷移する」に従い、5状態（pending_self_review / hidden_by_self /
 * visible_to_manager / adopted / hidden_by_manager）すべてから申請できる。
 * ただし2.3節の状態定義表では hidden_by_manager の本人操作欄に「削除」が書かれておらず、
 * 2.2節と2.3節で記述が揃っていない。本実装は明示的な2.2節の注記に従い全状態を許可する。
 * この不一致は報告済みの未決事項であり、2.3節に合わせて hidden_by_manager を除外する
 * 判断になった場合は、SELF_DELETABLE_STATUSES（下記）から1要素を外すだけで変更できる。
 *
 * 【bodyを受け取らない】deleted_reason はサーバー側で 'self_request' に固定し、
 * deleted_at もサーバー時刻のみを使う。クライアントから理由・時刻・ユーザーID・
 * Connection IDを一切受け取らない（受け取らないことで、任意値指定の経路自体を作らない）。
 *
 * 【応答】
 *   200 … 申請を受け付けた（論理削除済み）
 *   404 … 存在しない／別Connection／本人以外／既に申請済み（＝いずれも区別せず404）
 *   401/403/503 … 既存のConnectionコンテキスト解決と同じ応答
 */
import { NextResponse } from "next/server";
import type { CandidateRecord } from "@nicecatch/functions/repositories/candidateRepository";
import { authorizeSelfForCandidate, parseCandidateId } from "../../../_shared";

/**
 * FR-604：本人が削除申請できる遷移元のstatus（基本設計書2.2節の注記に従い全5状態）。
 * 配列として明示するのは、2.2節と2.3節の記述の不一致が解消されたときに
 * 1箇所だけ直せばよいようにするため。
 */
const SELF_DELETABLE_STATUSES: readonly CandidateRecord["status"][] = [
  "pending_self_review",
  "hidden_by_self",
  "visible_to_manager",
  "adopted",
  "hidden_by_manager",
];

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const candidateId = parseCandidateId(id);
  if (candidateId === undefined) {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  // 認可：認証済みユーザー／Connection／候補の存在／本人であること／既に論理削除済みでない
  // ことを、すべてサーバー側で確認する（authorizeSelfForCandidateは、他人の候補・
  // 別Connectionの候補・論理削除済みの候補をいずれも404で拒否する）。
  const auth = await authorizeSelfForCandidate(candidateId);
  if (!auth.ok) return auth.response;

  if (!SELF_DELETABLE_STATUSES.includes(auth.record.status)) {
    return NextResponse.json(
      { error: "Conflict", detail: `status=${auth.record.status} からは申請できません` },
      { status: 409 },
    );
  }

  try {
    // 時刻はサーバー側で生成する（クライアントから受け取らない）。
    const deletedAtIso = new Date().toISOString();
    const updated = await auth.repositories.candidateRepository.requestDeletionBySelf(
      auth.connectionId,
      candidateId,
      auth.selfUserId,
      deletedAtIso,
    );
    if (!updated) {
      // rowsAffected = 0。authorizeSelfForCandidateの確認後に状態が変わった場合
      // （同時実行での二重申請など）。存在しない場合と区別せず404を返し、
      // 「その候補は存在するが既に申請済みである」という情報を漏らさない。
      return NextResponse.json({ error: "Not Found" }, { status: 404 });
    }
    return NextResponse.json({ status: "deletion_requested" }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
