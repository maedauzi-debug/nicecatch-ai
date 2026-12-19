/**
 * 管理者候補操作（採用・非表示）の共通処理。
 * 対応：管理者候補の採用・非表示永続化。
 *
 * 【認可の考え方】認証されたユーザーだけでは「管理者かどうか」を判定できない。
 * 対象候補のactorUserIdが、認証ユーザーの配下メンバーに含まれるかを
 * orgRelationRepository.findMemberUserIdsで確認する（candidateViewService.
 * getCandidatesForManagerと同じ既存パターンを踏襲）。配下でない候補への操作は拒否する。
 *
 * 【重要】クライアントから送信されたuserIdを管理者本人として信用しない
 * （findByActorUserId・route.tsと同じ原則）。
 *
 * 管理者は、サーバー側で解決したConnectionコンテキスト
 * （Entra Tenant → M_CONNECTION → ORGANIZATION_MEMBERSHIP → M_USER）で特定する。
 * 管理者のuserIdはMembershipでリンク済みのm_user_id、候補・配下メンバーの検索は
 * そのconnection_idに限定する。ORGANIZATION_MEMBERSHIP.roleは管理者判定に使わない
 *。
 * 他Connectionの候補は「このConnectionに存在しない候補」として404で扱う。
 */
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { connectionContextErrorResponse, getConnectionContext } from "@/lib/connectionContext";
import { getManagerRepositories, type ManagerRepositories } from "@/lib/managerRepositories";

/**
 * 管理者が操作できないstatus。
 *
 * 一覧（GET /api/manager/candidates）はvisibilityFilter.tsのfilterForManagerで
 * pending_self_review・hidden_by_selfを除外し、件数にも含めない（FR-402・FR-408）。
 * しかしcandidate_idは連番のbigintであり推測できるため、一覧に出ない候補のIDを
 * 直接APIへ指定すれば採用・非表示が成立してしまう状態だった。
 * 要件定義書13節は「6節・FR-408等の閲覧制御は、いずれもアプリケーション層の
 * クエリ条件によって実現される」と明記しており、この層での防御が要件の前提である。
 *
 * そのため、一覧と同じ条件をAPI側でも検証する。SQLのWHERE条件だけに頼らず、
 * 取得したレコードのstatusをAPI側で確認する（SQLに条件を足すと、
 * 「候補が無い」と「操作できないstatus」をRepositoryが区別できなくなるため）。
 */
export const MANAGER_OPERABLE_EXCLUDED_STATUSES: readonly string[] = [
  "pending_self_review",
  "hidden_by_self",
];

/** 一覧に出ない候補は「存在しないもの」として扱う（既存のdeleted_at除外と同じ404） */
function isHiddenFromManager(status: string): boolean {
  return MANAGER_OPERABLE_EXCLUDED_STATUSES.includes(status);
}

/** 認証・Connection解決済みの管理者（管理者であること自体は配下メンバーの有無で判定する） */
export interface ManagerContext {
  connectionId: string;
  managerUserId: string;
  repositories: ManagerRepositories;
}

export type ManagerContextResult =
  ({ ok: true } & ManagerContext) | { ok: false; response: NextResponse };

/**
 * 認証済みユーザーのConnectionコンテキストを解決し、管理者のuserIdとConnection境界付きの
 * Repositoryを返す。未認証は401、Connection・Membershipを解決できない場合は403、
 * 業務DB未設定は503（lib/connectionContext.tsと同じ応答）。
 * 単一・一括・一覧・予定登録のすべての認可検証から共通で使う。
 */
export async function resolveManagerContext(): Promise<ManagerContextResult> {
  const result = await getConnectionContext(await headers());
  if (!result.ok) return { ok: false, response: connectionContextErrorResponse(result) };

  const repositories = getManagerRepositories();
  if (!repositories) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Service Unavailable" }, { status: 503 }),
    };
  }
  return {
    ok: true,
    connectionId: result.context.connectionId,
    managerUserId: result.context.mUserId,
    repositories,
  };
}

export type AuthorizeResult = ManagerContextResult;

/**
 * 認証済みユーザーを取得し、指定candidateIdの対象者(actor)の配下管理者であることを
 * 確認する。管理者でない場合・候補が存在しない場合は、それぞれ異なるレスポンスを返す。
 */
export async function authorizeManagerForCandidate(candidateId: number): Promise<AuthorizeResult> {
  const manager = await resolveManagerContext();
  if (!manager.ok) return manager;
  const { connectionId, managerUserId, repositories } = manager;

  const record = await repositories.candidateRepository.findById(connectionId, candidateId);
  if (!record) {
    return { ok: false, response: NextResponse.json({ error: "Not Found" }, { status: 404 }) };
  }

  // deleted_at設定済み（JOB-07による退職者
  // 論理削除）の候補は、Manager向け一覧（filterForManager）だけでなく、操作対象からも
  // 除外する。可視性ルールと同じ思想（管理者には見せない＝存在しないものとして扱う）
  // に合わせ、一覧取得時と同じ404で統一する。
  if (record.deletedAt !== undefined) {
    return { ok: false, response: NextResponse.json({ error: "Not Found" }, { status: 404 }) };
  }

  // 基本設計書10.2節の判定方式（findMemberUserIds）を、既存のgetCandidatesForManagerと
  // 同じ形で利用する。asOfDateは現在時刻とする。
  const memberUserIds = await repositories.orgRelationRepository.findMemberUserIds(
    connectionId,
    managerUserId,
    new Date().toISOString(),
  );
  if (!memberUserIds.includes(record.actorUserId)) {
    return { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }

  // 本人確認中（pending_self_review）・本人が非表示にしたもの
  // （hidden_by_self）は、一覧（filterForManager）と同じく存在しないものとして扱う。
  // 403ではなく404にするのは、「本人が何かを隠した」という事実自体を管理者に
  // 推測させないため（FR-408・基本設計書2.3節の設計判断）。既存のdeleted_at除外と
  // 同じ応答で統一する。
  //
  // 【判定順について】配下メンバー判定（403）より後に置く。配下外の候補に対する既存の
  // 応答（403）を変えないためである。この順序でも、管理者が本来操作できてしまう候補
  // （配下メンバーのpending_self_review・hidden_by_self）は確実に閉じられる。
  if (isHiddenFromManager(record.status)) {
    return { ok: false, response: NextResponse.json({ error: "Not Found" }, { status: 404 }) };
  }

  return manager;
}

export type BulkAuthorizeResult = ManagerContextResult;

/**
 * 一括採用のための、複数candidateIdの事前一括検証。
 *
 * 【原子性についての設計判断】要件定義書・基本設計書とも、一括操作の一部だけが
 * 成功した場合の挙動を明記していない。既存のInMemory実装にはDBトランザクション
 * 機構がないため、「全件成功または全件失敗」という完全な原子性を保証する仕組みを
 * 新設する代わりに、「実際の更新を行う前に、全candidateIdの存在確認・配下メンバー
 * 確認を先に全件行い、1件でも失敗すれば、どの候補も更新せず全体を拒否する」という
 * 事前検証パターンを採用する。これにより、更新フェーズに入る時点で全対象の正当性が
 * 確認済みとなり、「一部だけ採用される」という状態を実質的に回避する
 * （更新自体は同期的なMap操作のため、事前検証後の更新失敗は現実的に起こらない）。
 *
 * 他Connectionの候補IDは、存在しない候補IDと同じく404で全体を拒否する
 * （既存のall-or-nothing方針をそのまま適用し、部分成功の仕様は導入しない）。
 *
 * 空配列は不正な入力として拒否する（呼び出し元でチェックする）。
 */
export async function authorizeManagerForCandidates(
  candidateIds: readonly number[],
): Promise<BulkAuthorizeResult> {
  const manager = await resolveManagerContext();
  if (!manager.ok) return manager;
  const { connectionId, managerUserId, repositories } = manager;

  const memberUserIds = await repositories.orgRelationRepository.findMemberUserIds(
    connectionId,
    managerUserId,
    new Date().toISOString(),
  );

  for (const candidateId of candidateIds) {
    const record = await repositories.candidateRepository.findById(connectionId, candidateId);
    if (!record) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Not Found", detail: `candidateId=${candidateId}` },
          { status: 404 },
        ),
      };
    }
    // 単一操作（authorizeManagerForCandidate）と
    // 同じ理由・同じステータスでdeleted_at済み候補を拒否する。既存の「1件でも失敗すれば
    // 全体を拒否する」というall-or-nothingパターン（本関数のコメント参照）に、この
    // チェックも自然に組み込む。新しい部分成功仕様は導入しない。
    if (record.deletedAt !== undefined) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Not Found", detail: `candidateId=${candidateId}` },
          { status: 404 },
        ),
      };
    }
    if (!memberUserIds.includes(record.actorUserId)) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Forbidden", detail: `candidateId=${candidateId}` },
          { status: 403 },
        ),
      };
    }
    // 単一操作（authorizeManagerForCandidate）と同じ理由・同じステータス・
    // 同じ判定順で、pending_self_review・hidden_by_selfの候補を拒否する。既存の
    // 「1件でも失敗すれば全体を拒否する」all-or-nothingパターン（本関数のコメント参照）に
    // そのまま組み込み、「該当する1件だけを除いて残りを採用する」という部分成功仕様は
    // 導入しない。
    if (isHiddenFromManager(record.status)) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Not Found", detail: `candidateId=${candidateId}` },
          { status: 404 },
        ),
      };
    }
  }

  return manager;
}

export function parseCandidateId(idParam: string): number | undefined {
  const id = Number(idParam);
  return Number.isInteger(id) ? id : undefined;
}

export type AuthenticateManagerResult = ManagerContextResult;

/**
 * 候補一覧取得（GET /api/manager/candidates）用の認証・Connection解決のみ検証。
 * 個別candidateIdを対象としないため、authorizeManagerForCandidate（単一）・
 * authorizeManagerForCandidates（複数）とは異なり、配下メンバー確認は行わない
 * （一覧取得側で、取得後にfindMemberUserIdsを用いてfilterForManagerを適用するため）。
 */
export async function authenticateManager(): Promise<AuthenticateManagerResult> {
  return resolveManagerContext();
}
