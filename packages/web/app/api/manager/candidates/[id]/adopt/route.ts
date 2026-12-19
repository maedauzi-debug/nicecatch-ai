/**
 * POST /api/manager/candidates/[id]/adopt
 * 管理者による候補の採用（FR-403）。
 *
 * 【仕様】要件定義書に明記されていない情報（採用者・採用日時）は保存しない
 *。status = 'adopted' のみを更新する。
 */
import { NextResponse } from "next/server";
import { authorizeManagerForCandidate, parseCandidateId } from "../../_shared";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const candidateId = parseCandidateId(id);
  if (candidateId === undefined) {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const auth = await authorizeManagerForCandidate(candidateId);
  if (!auth.ok) return auth.response;

  try {
    await auth.repositories.candidateRepository.updateStatus(
      auth.connectionId,
      candidateId,
      "adopted",
    );
    return NextResponse.json({ status: "adopted" }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
