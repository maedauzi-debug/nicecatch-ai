/**
 * POST /api/self/candidates/[id]/self-use
 * 本人の「振り返りに使う」フラグ（FR-602）の永続化。
 *
 * body: { selfUseFlag: boolean }
 *
 * 【仕様】T_CANDIDATE.self_use_flag（BIT NOT NULL DEFAULT 0）のみを更新する。
 * statusは変更しない（振り返りフラグは可視性・状態遷移と独立した本人の目印であり、
 * 基本設計書2.2節のどの遷移にも関与しない）。
 *
 * 【トグルではなく値を受け取る理由】トグル（現在値を反転）にすると、複数タブ・
 * 二重送信で意図と逆の値が確定しうる。設定したい値をそのまま受け取れば、同じ
 * リクエストを何度送っても結果が変わらない（冪等）。
 *
 * 【どのstatusでも操作できる】振り返りフラグは本人だけが使う目印で、管理者の
 * 可視性（filterForManagerはself_use_flagを見ない）に影響しないため、
 * FR-606の非表示操作のようなstatus制限は設けない。
 */
import { NextResponse } from "next/server";
import { authorizeSelfForCandidate, parseCandidateId } from "../../../_shared";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const candidateId = parseCandidateId(id);
  if (candidateId === undefined) {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const auth = await authorizeSelfForCandidate(candidateId);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }
  const selfUseFlag = (body as { selfUseFlag?: unknown })?.selfUseFlag;
  if (typeof selfUseFlag !== "boolean") {
    return NextResponse.json(
      { error: "Bad Request", detail: "invalid selfUseFlag" },
      { status: 400 },
    );
  }

  try {
    await auth.repositories.candidateRepository.updateSelfUseFlag(
      auth.connectionId,
      candidateId,
      selfUseFlag,
    );
    return NextResponse.json({ selfUseFlag }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
