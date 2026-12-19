/**
 * 組織上下関係Repository（Connection境界付き、Web用・Kysely実装）。Web Track B-6。
 *
 * 【Connection境界】functions側AzureSqlOrgRelationRepository.findMemberUserIdsは
 * manager_user_idだけで検索する。manager向けAPIでは、この代わりに
 * `connection_id = @connectionId` を必須とする本実装を使う。connectionIdはサーバー側で解決した
 * 値（lib/connectionContext.tsのConnectionコンテキスト）だけを渡すこと。
 * functions側の実装・JOB-06の経路は変更しない。
 *
 * 【有効期間】functions側SQL実装と同じ条件（valid_from <= 基準日 AND (valid_to IS NULL OR
 * valid_to >= 基準日)、両端を含む）。functions側は基準日をDATE型で渡すため、日付部分だけで
 * 比較される。Kyselyは日時をDateTime型で送るため、同じ結果になるよう基準日の日付部分（UTC）の
 * 0時を渡す（valid_toの当日も有効のまま）。
 */
import type { Kysely } from "kysely";
import type { OrgRelationRepository } from "@nicecatch/functions/repositories/orgRelationRepository";
import type { WebDatabase } from "./db";

export interface ConnectionScopedOrgRelationRepository {
  /** 指定Connection内で、管理者の基準日時点で有効な配下メンバーのuserId一覧を返す */
  findMemberUserIds(
    connectionId: string,
    managerUserId: string,
    asOfDate: string,
  ): Promise<string[]>;
}

export class KyselyOrgRelationRepository implements ConnectionScopedOrgRelationRepository {
  constructor(private readonly db: Kysely<WebDatabase>) {}

  async findMemberUserIds(
    connectionId: string,
    managerUserId: string,
    asOfDate: string,
  ): Promise<string[]> {
    const asOf = new Date(`${asOfDate.slice(0, 10)}T00:00:00.000Z`);
    const rows = await this.db
      .selectFrom("M_ORG_RELATION")
      .select("member_user_id")
      .distinct()
      .where("connection_id", "=", connectionId)
      .where("manager_user_id", "=", managerUserId)
      .where("valid_from", "<=", asOf)
      .where((eb) => eb.or([eb("valid_to", "is", null), eb("valid_to", ">=", asOf)]))
      .execute();
    return rows.map((r) => r.member_user_id);
  }
}

/**
 * functions側getCandidatesForManager（管理者向け候補取得の唯一の経路）へ渡すため、指定
 * Connectionに固定したOrgRelationRepositoryを作る。getCandidatesForManagerが使うのは
 * findMemberUserIdsだけであり、それ以外のメソッドはConnection境界を持たないため呼び出しを拒否する。
 */
export function bindOrgRelationToConnection(
  repository: ConnectionScopedOrgRelationRepository,
  connectionId: string,
): OrgRelationRepository {
  const unsupported = (): never => {
    throw new Error("Connection境界のないOrgRelationRepositoryのメソッドは使用できません");
  };
  return {
    findMemberUserIds: (managerUserId, asOfDate) =>
      repository.findMemberUserIds(connectionId, managerUserId, asOfDate),
    findManagerUserId: unsupported,
    findMembersWithoutManager: unsupported,
    syncEntraRelations: unsupported,
  };
}
