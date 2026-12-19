/**
 * GET /api/self/candidates
 * 本人候補一覧取得API。
 * 対応：一連の設計判断（Candidateモデル方針B、API構成案B、
 * Better Auth + Entra ID認証、BLOCKER再評価での経路確定）。
 *
 * Connection境界・Azure SQLへ切り替えた。
 * 処理順序：
 * 1. Connectionコンテキストをサーバー側で解決する（lib/connectionContext.ts）
 *    セッション → Microsoftアカウント（Tenant ID・Object ID） → M_CONNECTION →
 *    ORGANIZATION_MEMBERSHIP → m_user_id。未認証は401、未登録Tenant・Membershipなし・
 *    M_USER未リンクは403（理由コードのみ返す）、業務DB未設定は503。
 * 2. 解決したconnection_idとm_user_id（そのConnectionにおける本人のM_USER.user_id）で
 *    候補を検索する（KyselyCandidateRepository.findByActorUserId。SQLは必ずconnection_idで絞る）
 * 3. candidateViewService.getCandidatesForSelfを経由する（FR-408秘匿処理を含む）
 * 4. toCandidateApiResponseでMapper変換し、JSONとして返却
 *
 * 【重要】クライアントから送信されたuser_id・connection_id・tenant IDは一切参照しない
 * （GETはrequestを受け取らない。query parameter・request body・独自ヘッダーのいずれも読まない）。
 */
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { getCandidatesForSelf } from "@nicecatch/functions/lib/candidateViewService";
import { toCandidateApiResponse } from "@nicecatch/functions/lib/candidateApiMapper";
import { connectionContextErrorResponse, getConnectionContext } from "@/lib/connectionContext";
import { getWebDb } from "@/lib/db";
import { KyselyCandidateRepository } from "@/lib/kyselyCandidateRepository";

export async function GET() {
  const result = await getConnectionContext(await headers());
  if (!result.ok) {
    return connectionContextErrorResponse(result);
  }
  const { connectionId, mUserId } = result.context;

  // getConnectionContextは業務DB未設定時に503を返すため、ここでは通常undefinedにならない。
  const db = getWebDb();
  if (!db) {
    return NextResponse.json({ error: "Service Unavailable" }, { status: 503 });
  }

  try {
    const candidateRepository = new KyselyCandidateRepository(db);
    const candidates = await candidateRepository.findByActorUserId(connectionId, mUserId);
    const visibleCandidates = getCandidatesForSelf(candidates, mUserId);
    const response = visibleCandidates.map(toCandidateApiResponse);

    return NextResponse.json({ candidates: response }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
