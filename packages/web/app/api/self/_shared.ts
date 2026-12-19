/**
 * 本人候補操作（非表示・解除・振り返りフラグ・コメント）の共通処理。
 * 対応：FR-606（本人による非表示）・FR-602（振り返りフラグ）・FR-603（本人コメント）。
 *
 * 【認可の考え方】管理者APIの配下メンバー判定（M_ORG_RELATION・findMemberUserIds）は
 * 一切使わない。本人操作の認可条件は「対象候補のactor_user_idが、サーバー側で解決した
 * Connectionコンテキストのm_user_idと一致すること」だけである
 * （管理者権限を流用して本人操作を実装しない、という指示に従う）。
 *
 * 【重要】クライアントから送信されたuserId・connection_id・tenant IDは一切信用しない。
 * Connection・本人の特定は、セッションCookieからサーバー側で解決した値のみを使う
 * （lib/connectionContext.ts。manager側の_shared.tsと同じ原則）。
 *
 * 【他人の候補を404で返す理由】FR-601「本人は自分に関する候補のみを閲覧できる」に従い、
 * 本人以外が対象者の候補は「存在しないもの」として扱う。403（Forbidden）で返すと
 * 「そのIDの候補は存在する」という事実が本人以外に伝わるため、候補IDが連番である
 * 本システムでは存在推測の手がかりになる。別Connectionの候補も、Connection境界付きの
 * findByIdがundefinedを返すため同じ404になる。
 */
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import type { CandidateRecord } from "@nicecatch/functions/repositories/candidateRepository";
import { connectionContextErrorResponse, getConnectionContext } from "@/lib/connectionContext";
import { getSelfRepositories, type SelfRepositories } from "@/lib/selfRepositories";
// 遷移元statusの判定は画面側（SelfCandidateList）とも共有する（lib/selfCandidateStatus.ts）。
import { isSelfHideable, isSelfUnhideable } from "@/lib/selfCandidateStatus";

export { isSelfHideable, isSelfUnhideable };

/** 認証・Connection解決済みの本人コンテキスト */
export interface SelfContext {
  connectionId: string;
  /** そのConnectionにおける本人のM_USER.user_id（= Entra Object ID） */
  selfUserId: string;
  repositories: SelfRepositories;
}

export type SelfContextResult =
  ({ ok: true } & SelfContext) | { ok: false; response: NextResponse };

/**
 * セッションからConnectionコンテキストを解決し、本人のuserIdとConnection境界付きの
 * Repositoryを返す。未認証は401、Connection・Membershipを解決できない場合は403、
 * 業務DB未設定は503（lib/connectionContext.ts・manager側_shared.tsと同じ応答）。
 */
export async function resolveSelfContext(): Promise<SelfContextResult> {
  const result = await getConnectionContext(await headers());
  if (!result.ok) return { ok: false, response: connectionContextErrorResponse(result) };

  const repositories = getSelfRepositories();
  if (!repositories) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Service Unavailable" }, { status: 503 }),
    };
  }
  return {
    ok: true,
    connectionId: result.context.connectionId,
    selfUserId: result.context.mUserId,
    repositories,
  };
}

export type AuthorizeSelfResult =
  ({ ok: true; record: CandidateRecord } & SelfContext) | { ok: false; response: NextResponse };

/**
 * 指定candidateIdが、ログイン中の本人が対象者（actor）である候補であることを確認する。
 * 対象外・存在しない・別Connection・論理削除済みはいずれも404で統一する。
 */
export async function authorizeSelfForCandidate(candidateId: number): Promise<AuthorizeSelfResult> {
  const self = await resolveSelfContext();
  if (!self.ok) return self;
  const { connectionId, selfUserId, repositories } = self;

  const record = await repositories.candidateRepository.findById(connectionId, candidateId);
  if (!record) {
    return { ok: false, response: NextResponse.json({ error: "Not Found" }, { status: 404 }) };
  }
  // 論理削除済み（JOB-07による退職者削除）は、manager側と同じく操作対象から除外する。
  if (record.deletedAt !== undefined) {
    return { ok: false, response: NextResponse.json({ error: "Not Found" }, { status: 404 }) };
  }
  // 本人判定。クライアントから渡されたIDではなく、セッションから解決したm_user_idで比較する。
  if (record.actorUserId !== selfUserId) {
    return { ok: false, response: NextResponse.json({ error: "Not Found" }, { status: 404 }) };
  }

  return { ok: true, record, connectionId, selfUserId, repositories };
}

export function parseCandidateId(idParam: string): number | undefined {
  const id = Number(idParam);
  return Number.isInteger(id) ? id : undefined;
}

/** 遷移元として許可されないstatusだった場合の応答（409 Conflict） */
export function statusConflictResponse(currentStatus: string): NextResponse {
  return NextResponse.json(
    { error: "Conflict", detail: `status=${currentStatus} からは操作できません` },
    { status: 409 },
  );
}
