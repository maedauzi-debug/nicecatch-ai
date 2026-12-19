/**
 * POST /api/self/candidates/[id]/hide
 * 本人による非表示（FR-606。基本設計書SC-04 操作①「上司に共有しない」）。
 *
 * 【仕様】bodyは受け取らない。本人の非表示に理由入力は不要（基本設計書SC-04：
 * 「理由入力は任意」）であり、hide_reason_type・hide_reason_noteは管理者が入力した
 * 非表示理由（FR-404・FR-408）を保持する列のため更新しない。
 * 操作者・操作日時も保存しない（確定方針。T_CANDIDATEに
 * 対応する列が存在しない）。
 *
 * 【遷移】遷移元（pending_self_review / visible_to_manager / adopted）に関わらず、
 * 遷移先はhidden_by_self固定（hidden_by='self'）。adoptedから非表示にした場合、
 * 採用済み状態は維持しない。
 */
import { NextResponse } from "next/server";
import {
  authorizeSelfForCandidate,
  parseCandidateId,
  statusConflictResponse,
  isSelfHideable,
} from "../../../_shared";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const candidateId = parseCandidateId(id);
  if (candidateId === undefined) {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const auth = await authorizeSelfForCandidate(candidateId);
  if (!auth.ok) return auth.response;

  if (!isSelfHideable(auth.record.status)) {
    return statusConflictResponse(auth.record.status);
  }

  try {
    await auth.repositories.candidateRepository.hideBySelf(auth.connectionId, candidateId);
    return NextResponse.json({ status: "hidden_by_self" }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
