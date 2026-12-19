/**
 * POST /api/self/candidates/[id]/unhide
 * 本人による非表示の解除（FR-606。基本設計書2.2節「hidden_by_self → 本人が解除 →
 * visible_to_manager」、2.3節の状態定義表「hidden_by_self：本人＝閲覧・解除・削除」）。
 *
 * 【仕様】遷移元はhidden_by_selfのみ。遷移先はvisible_to_managerで、hidden_byはNULLへ戻す。
 * 元のstatusがadoptedだった候補を解除した場合もvisible_to_managerとする（採用は管理者の
 * 判断であり、本人の解除操作で復元しない。指示により確定）。
 *
 * 【本人の「共有可」（pending_self_review → visible_to_manager）は対象外】
 * 要件定義書FR-606は確認期間経過後の自動公開（JOB-05）のみを求めており、本人が能動的に
 * 公開する操作を要求する記述がないため、今回は実装しない。
 */
import { NextResponse } from "next/server";
import {
  authorizeSelfForCandidate,
  parseCandidateId,
  statusConflictResponse,
  isSelfUnhideable,
} from "../../../_shared";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const candidateId = parseCandidateId(id);
  if (candidateId === undefined) {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const auth = await authorizeSelfForCandidate(candidateId);
  if (!auth.ok) return auth.response;

  if (!isSelfUnhideable(auth.record.status)) {
    return statusConflictResponse(auth.record.status);
  }

  try {
    await auth.repositories.candidateRepository.unhideBySelf(auth.connectionId, candidateId);
    return NextResponse.json({ status: "visible_to_manager" }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
