/**
 * GET/POST /api/manager/candidates/[id]/comments
 * 管理者によるコメントの取得・追加（FR-403「候補ごとに採用／非表示／コメント追加の
 * 操作ができる」のうち、未実装だったコメント部分）。
 *
 * POST body: { commentText: string }
 *
 * 【認可】既存のauthorizeManagerForCandidateをそのまま使う（配下メンバー判定＝
 * M_ORG_RELATION、Connection境界、deleted_at除外、statusガード）。認可を新規に
 * 実装しない・既存の認可を弱めない。配下でない候補・別Connectionの候補・
 * pending_self_review／hidden_by_selfの候補へは、このAPIからも書き込めない。
 *
 * 【author_user_idをクライアントから受け取らない】セッションから解決した管理者の
 * m_user_idを使う。FK_COMMENT_USER（connection_id, author_user_id → M_USER）により、
 * そのConnectionのM_USERに実在しないユーザーIDでは登録できない。
 *
 * 【操作日時について】T_CANDIDATE_COMMENT.created_atはDB側のDEFAULT sysutcdatetime()に
 * 委ねる。これはT_CANDIDATEのstatus更新で「管理者個人のuserId・操作日時は保存しない」
 *とした方針と矛盾しない。コメントは本文そのものが管理者の
 * 記述であり、誰がいつ書いたかが本文の意味の一部になるため、既存のテーブル定義
 * （author_user_id NOT NULL・created_at NOT NULL DEFAULT）に従う。
 */
import { NextResponse } from "next/server";
import { authorizeManagerForCandidate, parseCandidateId } from "../../_shared";
import { getCandidateCommentRepository } from "@/lib/commentRepositories";
import { validateCommentText } from "@/lib/kyselyCandidateCommentRepository";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const candidateId = parseCandidateId(id);
  if (candidateId === undefined) {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const auth = await authorizeManagerForCandidate(candidateId);
  if (!auth.ok) return auth.response;

  const commentRepository = getCandidateCommentRepository();
  if (!commentRepository) {
    return NextResponse.json({ error: "Service Unavailable" }, { status: 503 });
  }

  try {
    const byCandidate = await commentRepository.findByCandidateIds(auth.connectionId, [
      candidateId,
    ]);
    return NextResponse.json({ comments: byCandidate.get(candidateId) ?? [] }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const candidateId = parseCandidateId(id);
  if (candidateId === undefined) {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const auth = await authorizeManagerForCandidate(candidateId);
  if (!auth.ok) return auth.response;

  const commentRepository = getCandidateCommentRepository();
  if (!commentRepository) {
    return NextResponse.json({ error: "Service Unavailable" }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }
  const validated = validateCommentText((body as { commentText?: unknown })?.commentText);
  if (!validated.ok) {
    return NextResponse.json(
      { error: "Bad Request", detail: "invalid commentText" },
      { status: 400 },
    );
  }

  try {
    await commentRepository.insertComment({
      connectionId: auth.connectionId,
      candidateId,
      authorType: "manager",
      authorUserId: auth.managerUserId,
      commentText: validated.text,
    });
    return NextResponse.json({ authorType: "manager" }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
