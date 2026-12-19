/**
 * GET/POST /api/self/candidates/[id]/comments
 * 本人によるコメントの取得・追記（FR-603）。
 *
 * POST body: { commentText: string }
 *
 * 【保存先】T_CANDIDATE_COMMENT（既存テーブル。author_typeで本人／管理者を区別する
 * 設計＝基本設計書6.2節）。DB変更は行っていない。
 *
 * 【author_user_idをクライアントから受け取らない】セッションから解決した本人の
 * m_user_idを使う。FK_COMMENT_USER（connection_id, author_user_id → M_USER）があるため、
 * そのConnectionのM_USERに実在しないユーザーIDでは登録できない。
 *
 * 【GETで管理者コメントも返す理由】基本設計書2.3節で本人はhidden_by_manager状態でも
 * 「閲覧可（理由は不可視）」とされており、秘匿対象は非表示理由（FR-408）であって
 * コメントではない。ただし管理者コメントを本人に見せるかは要件に記載がないため、
 * 画面側（SelfCandidateList）では本人のコメントだけを表示する（安全側。
 * 最終判断は人間に委ねる）。APIは保存されている事実をそのまま返す。
 */
import { NextResponse } from "next/server";
import { authorizeSelfForCandidate, parseCandidateId } from "../../../_shared";
import { getCandidateCommentRepository } from "@/lib/commentRepositories";
import { validateCommentText } from "@/lib/kyselyCandidateCommentRepository";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const candidateId = parseCandidateId(id);
  if (candidateId === undefined) {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const auth = await authorizeSelfForCandidate(candidateId);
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

  const auth = await authorizeSelfForCandidate(candidateId);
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
      authorType: "self",
      authorUserId: auth.selfUserId,
      commentText: validated.text,
    });
    return NextResponse.json({ authorType: "self" }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
