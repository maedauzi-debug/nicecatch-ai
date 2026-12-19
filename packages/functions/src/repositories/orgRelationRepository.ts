/**
 * 組織上下関係（M_ORG_RELATION）の永続化インターフェース。
 * 対応：要件定義書 FR-108、基本設計書 6.2節（M_ORG_RELATION）・10.2節（判定方式の3案比較）
 *
 * 【なぜ必要か】visibilityFilter.filterForManager() は「配下メンバーのuserId一覧」を
 * 引数として受け取る設計になっているが、その一覧を実際に算出する仕組みがこれまで
 * 存在しなかった。本ツールのアクセス制御は「管理者は自分の配下メンバーの候補だけを見る」
 * という前提に立っており、この判定が抜けているとFR-402が実質的に成立しない。
 *
 * 【取得方式】基本設計書10.2節のとおり、Entra IDのmanager属性（source="entra"）を
 * 第一候補とし、未整備の場合はCSVインポート（source="csv"）で補完する。両方が混在しても
 * よい設計とし、sourceカラムでどちらに由来するかを追跡できるようにする。
 *
 * 【異動対応】valid_from / valid_to により有効期間を持つ。過去の上下関係のレコードを
 * 削除せず残すことで、異動後に「異動前の期間の候補を、当時の上司が見られてしまう」といった
 * 事態を避けつつ、監査時に当時の関係を追跡できる。
 *
 * 【本番実装は未着手】ここではインターフェースとインメモリ実装のみを提供する。
 * Azure SQLに対する実装（mssql/tedious等）と、Entra IDから同期するJOB-00は別途必要。
 */

export type OrgRelationSource = "entra" | "csv";

import sql from "mssql";

export interface OrgRelation {
  managerUserId: string;
  memberUserId: string;
  source: OrgRelationSource;
  /** 有効期間の開始日（YYYY-MM-DD） */
  validFrom: string;
  /** 有効期間の終了日（YYYY-MM-DD）。未設定（undefined）なら現在も有効 */
  validTo?: string;
  /**
   * M_ORG_RELATION.connection_id。InMemory実装のfindMemberUserIdsInConnectionは、
   * この値が一致する関係だけを返す（未設定の関係はどのConnectionにも属さない）。
   */
  connectionId?: string;
}

export interface OrgRelationRepository {
  /** 指定管理者の、基準日時点で有効な配下メンバーのuserId一覧を返す */
  findMemberUserIds(managerUserId: string, asOfDate: string): Promise<string[]>;
  /** 指定メンバーの、基準日時点で有効な上司のuserIdを返す（未設定ならundefined） */
  findManagerUserId(memberUserId: string, asOfDate: string): Promise<string | undefined>;
  /** 上司が設定されていないメンバーの一覧（運用画面での「上司未設定」検知用。基本設計書10.2節） */
  findMembersWithoutManager(allUserIds: readonly string[], asOfDate: string): Promise<string[]>;

  /**
   * Entra ID由来（source="entra"）の上司・部下関係を同期する。
   * 対応：基本設計書「異動対応」（既存関係を物理削除・上書きせず、現在有効な関係を
   * 終了させた上で新規関係を追加する）という既存の確定済み設計方針をそのまま実装する。
   *
   * 処理：
   * 1. 現在有効（validTo未設定）かつsource="entra"のDB上の関係と、currentRelationsを比較する
   * 2. DB上に現在有効として存在するが、currentRelationsに存在しない組み合わせは、
   *    validToをasOfDateに設定して終了させる（削除しない）
   * 3. currentRelationsに存在するが、DB上に現在有効なentra関係として存在しない組み合わせは、
   *    source="entra"・validFrom=asOfDate・validTo未設定で新規追加する
   * 4. 両方に存在する組み合わせは変更しない
   *
   * source="csv"のレコードは比較・変更対象に一切含めない（CSVインポート処理自体は
   * 本メソッドの対象外。別途の仕様確定を要する）。
   *
   * 【トランザクション境界】Azure SQL実装では、終了処理（複数件のUPDATE）と
   * 追加処理（複数件のINSERT）を単一トランザクション内で実行すること。
   * 一部のみ成功した場合、組織関係が不整合な状態（配下メンバーの空白期間等）に
   * なり、FR-402（配下メンバーのみ閲覧）の判定に直接影響するため。
   *
   * connectionId：M_ORG_RELATION.connection_id（NOT NULL・DEFAULTなし）へ
   * 新規追加する際に書き込むConnection ID。
   * 比較対象（処理1）・終了処理（処理2）も、このconnectionIdの関係に限定する。
   * JOB-00はConnectionごとに実行されるため、限定しないと、あるConnectionの同期が
   * 他Connectionの関係を「currentRelationsに存在しない」とみなして終了させてしまう。
   */
  syncEntraRelations(
    currentRelations: readonly { managerUserId: string; memberUserId: string }[],
    asOfDate: string,
    connectionId: string,
  ): Promise<void>;
}

/**
 * 組織上下関係の、Connection境界付きの参照。
 *
 * 【なぜ別interfaceか】OrgRelationRepository.findMemberUserIdsはmanager_user_idだけで検索し、
 * Connectionで絞り込まない。既存interfaceにメソッドを追加すると、
 * それを実装するWeb側のアダプター（web/lib/kyselyOrgRelationRepository.ts）まで変更が必要になる
 * ため、ConnectionScopedCandidateRepositoryと同じく別interfaceとして追加する。
 * 既存のfindMemberUserIdsは変更しない。
 */
export interface ConnectionScopedOrgRelationRepository {
  /** 指定Connection内で、管理者の基準日時点で有効な配下メンバーのuserId一覧を返す */
  findMemberUserIdsInConnection(
    connectionId: string,
    managerUserId: string,
    asOfDate: string,
  ): Promise<string[]>;
}

/**
 * getCandidatesForManager（管理者向け候補取得の唯一の経路）へ渡すため、指定Connectionに
 * 固定したOrgRelationRepositoryを作る（Web側bindOrgRelationToConnectionと同じ考え方）。
 * getCandidatesForManagerが使うのはfindMemberUserIdsだけであり、それ以外のメソッドは
 * Connection境界を持たないため呼び出しを拒否する。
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
      repository.findMemberUserIdsInConnection(connectionId, managerUserId, asOfDate),
    findManagerUserId: unsupported,
    findMembersWithoutManager: unsupported,
    syncEntraRelations: unsupported,
  };
}

/**
 * 指定日が有効期間内かを判定する。
 * validToが未設定の場合は「現在も有効」とみなす。
 * 境界値は両端を含む（validFrom <= asOf <= validTo）。
 */
function isActiveOn(relation: OrgRelation, asOfDate: string): boolean {
  if (asOfDate < relation.validFrom) return false;
  if (relation.validTo !== undefined && asOfDate > relation.validTo) return false;
  return true;
}

/**
 * インメモリ実装。テスト・ローカル動作確認専用。本番では使わない。
 */
export class InMemoryOrgRelationRepository
  implements OrgRelationRepository, ConnectionScopedOrgRelationRepository
{
  private relations: OrgRelation[] = [];

  constructor(initialRelations: readonly OrgRelation[] = []) {
    this.relations = [...initialRelations];
  }

  async findMemberUserIds(managerUserId: string, asOfDate: string): Promise<string[]> {
    const memberIds = this.relations
      .filter((r) => r.managerUserId === managerUserId && isActiveOn(r, asOfDate))
      .map((r) => r.memberUserId);
    // 同一メンバーがentra由来・csv由来で重複登録されている場合に備えて重複を除く
    return [...new Set(memberIds)];
  }

  // findMemberUserIdsと同じ判定に、関係のconnectionIdの一致を加える。
  async findMemberUserIdsInConnection(
    connectionId: string,
    managerUserId: string,
    asOfDate: string,
  ): Promise<string[]> {
    const memberIds = this.relations
      .filter(
        (r) =>
          r.connectionId === connectionId &&
          r.managerUserId === managerUserId &&
          isActiveOn(r, asOfDate),
      )
      .map((r) => r.memberUserId);
    return [...new Set(memberIds)];
  }

  async findManagerUserId(memberUserId: string, asOfDate: string): Promise<string | undefined> {
    const matches = this.relations.filter(
      (r) => r.memberUserId === memberUserId && isActiveOn(r, asOfDate),
    );
    if (matches.length === 0) return undefined;
    // 同一メンバーに複数の上司が登録されている場合、Entra ID由来を優先する
    // （基本設計書10.2節：Entra IDのmanager属性が第一候補、CSVはフォールバック）
    const entraMatch = matches.find((r) => r.source === "entra");
    return (entraMatch ?? matches[0])!.managerUserId;
  }

  async findMembersWithoutManager(
    allUserIds: readonly string[],
    asOfDate: string,
  ): Promise<string[]> {
    const membersWithManager = new Set(
      this.relations.filter((r) => isActiveOn(r, asOfDate)).map((r) => r.memberUserId),
    );
    return allUserIds.filter((userId) => !membersWithManager.has(userId));
  }

  // connectionIdはインターフェースへの追従のみ（InMemory実装は関係を
  // Connection単位では保持しない）。
  async syncEntraRelations(
    currentRelations: readonly { managerUserId: string; memberUserId: string }[],
    asOfDate: string,
    _connectionId: string,
  ): Promise<void> {
    const currentSet = new Set(currentRelations.map((r) => `${r.managerUserId}:${r.memberUserId}`));

    // ケース2：DB上に現在有効なentra関係として存在するが、currentRelationsに存在しない
    // 組み合わせを終了させる（削除・上書きはしない）
    for (const relation of this.relations) {
      if (relation.source !== "entra") continue;
      if (!isActiveOn(relation, asOfDate)) continue;
      const key = `${relation.managerUserId}:${relation.memberUserId}`;
      if (!currentSet.has(key)) {
        relation.validTo = asOfDate;
      }
    }

    // ケース3：currentRelationsに存在するが、DB上に現在有効なentra関係として
    // 存在しない組み合わせを新規追加する
    const activeEntraSet = new Set(
      this.relations
        .filter((r) => r.source === "entra" && isActiveOn(r, asOfDate))
        .map((r) => `${r.managerUserId}:${r.memberUserId}`),
    );
    for (const current of currentRelations) {
      const key = `${current.managerUserId}:${current.memberUserId}`;
      if (!activeEntraSet.has(key)) {
        this.relations.push({
          managerUserId: current.managerUserId,
          memberUserId: current.memberUserId,
          source: "entra",
          validFrom: asOfDate,
        });
      }
    }
    // ケース1（両方に存在）：ループ内でどちらの条件にも一致しないため、自然に何もしない
  }

  /** テスト用：関係を追加する */
  add(relation: OrgRelation): void {
    this.relations.push(relation);
  }

  /** テスト用：内部状態を全消去する */
  clear(): void {
    this.relations = [];
  }
}

/**
 * Azure SQL実装（M_ORG_RELATION）。
 * 対応：infra/sql/001_init_schema.sqlのM_ORG_RELATIONテーブル定義。
 * AzureSqlUserRepository等（既存実装）と同じ設計パターンを踏襲する。
 *
 * 【isActiveOnの再現】InMemory実装のisActiveOn（validFrom <= asOfDate かつ
 * (validToが未設定 または asOfDate <= validTo)）を、SQLのWHERE条件として
 * そのまま再現する：valid_from <= @asOfDate AND (valid_to IS NULL OR valid_to >= @asOfDate)。
 * valid_from/valid_toはDATE型のため、asOfDate（ISO日時文字列）はそのまま
 * DATE型として比較可能（SQL Serverが日時文字列からDATEへ暗黙変換する）。
 */
export class AzureSqlOrgRelationRepository
  implements OrgRelationRepository, ConnectionScopedOrgRelationRepository
{
  constructor(private getPool: () => Promise<sql.ConnectionPool>) {}

  async findMemberUserIds(managerUserId: string, asOfDate: string): Promise<string[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("managerUserId", sql.NVarChar(100), managerUserId)
      .input("asOfDate", sql.Date, new Date(asOfDate))
      .query(
        "SELECT DISTINCT member_user_id FROM M_ORG_RELATION " +
          "WHERE manager_user_id = @managerUserId " +
          "AND valid_from <= @asOfDate AND (valid_to IS NULL OR valid_to >= @asOfDate)",
      );
    return (result.recordset as { member_user_id: string }[]).map((row) => row.member_user_id);
  }

  // findMemberUserIdsと同じ条件に `connection_id = @connectionId` を加える。
  async findMemberUserIdsInConnection(
    connectionId: string,
    managerUserId: string,
    asOfDate: string,
  ): Promise<string[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("connectionId", sql.NVarChar(50), connectionId)
      .input("managerUserId", sql.NVarChar(100), managerUserId)
      .input("asOfDate", sql.Date, new Date(asOfDate))
      .query(
        "SELECT DISTINCT member_user_id FROM M_ORG_RELATION " +
          "WHERE connection_id = @connectionId AND manager_user_id = @managerUserId " +
          "AND valid_from <= @asOfDate AND (valid_to IS NULL OR valid_to >= @asOfDate)",
      );
    return (result.recordset as { member_user_id: string }[]).map((row) => row.member_user_id);
  }

  async findManagerUserId(memberUserId: string, asOfDate: string): Promise<string | undefined> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("memberUserId", sql.NVarChar(100), memberUserId)
      .input("asOfDate", sql.Date, new Date(asOfDate))
      .query(
        "SELECT manager_user_id, source FROM M_ORG_RELATION " +
          "WHERE member_user_id = @memberUserId " +
          "AND valid_from <= @asOfDate AND (valid_to IS NULL OR valid_to >= @asOfDate)",
      );
    const rows = result.recordset as { manager_user_id: string; source: string }[];
    if (rows.length === 0) return undefined;
    // InMemory実装と同じ優先順位：Entra ID由来を優先する（基本設計書10.2節）
    const entraMatch = rows.find((r) => r.source === "entra");
    return (entraMatch ?? rows[0])!.manager_user_id;
  }

  async findMembersWithoutManager(
    allUserIds: readonly string[],
    asOfDate: string,
  ): Promise<string[]> {
    // InMemory実装と同じ挙動：空配列に対する結果は常に空配列（クエリを実行せず返す。
    // IN句が空だとSQL構文エラーになるため、findVisibleToManagerと同じ対応）。
    if (allUserIds.length === 0) return [];

    const pool = await this.getPool();
    const request = pool.request().input("asOfDate", sql.Date, new Date(asOfDate));
    // 可変長IN句：mssql.Table（TVP）はDBスキーマ変更を要するため使用しない
    //。動的プレースホルダ生成方式を用いる。
    const placeholders = allUserIds.map((userId, i) => {
      const paramName = `userId${i}`;
      request.input(paramName, sql.NVarChar(100), userId);
      return `@${paramName}`;
    });

    const result = await request.query(
      `SELECT user_id FROM (VALUES (${placeholders.map((p) => `(${p})`).join("), (")})) ` +
        "AS candidates(user_id) " +
        "WHERE candidates.user_id NOT IN (" +
        "SELECT member_user_id FROM M_ORG_RELATION " +
        "WHERE valid_from <= @asOfDate AND (valid_to IS NULL OR valid_to >= @asOfDate))",
    );
    return (result.recordset as { user_id: string }[]).map((row) => row.user_id);
  }

  async syncEntraRelations(
    currentRelations: readonly { managerUserId: string; memberUserId: string }[],
    asOfDate: string,
    connectionId: string,
  ): Promise<void> {
    const pool = await this.getPool();

    // 【トランザクション境界】interfaceのJSDocに明記された既存仕様：
    // 「終了処理（複数件のUPDATE）と追加処理（複数件のINSERT）を単一トランザクション内で
    // 実行すること。一部のみ成功した場合、組織関係が不整合な状態になり、FR-402の判定に
    // 直接影響するため」。既存Azure SQL実装6+3メソッドにTransactionの前例はないが
    //、これは新しい設計判断ではなく、既存interfaceが要求する
    // 仕様をそのまま実装するものである。
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      // ケース2：DB上に現在有効なentra関係として存在するが、currentRelationsに
      // 存在しない組み合わせを終了させる（削除ではなくvalid_toの設定）。
      // 現在有効なentra関係を全件取得し、アプリケーション側でInMemoryと同じ差分判定を行う。
      // 同期対象のConnectionの関係に限定する（他Connectionの関係を終了させない）。
      const activeEntraResult = await transaction
        .request()
        .input("connectionId", sql.NVarChar(50), connectionId)
        .input("asOfDate", sql.Date, new Date(asOfDate))
        .query(
          "SELECT manager_user_id, member_user_id FROM M_ORG_RELATION " +
            "WHERE connection_id = @connectionId AND source = 'entra' AND valid_from <= @asOfDate " +
            "AND (valid_to IS NULL OR valid_to >= @asOfDate)",
        );
      const activeEntraRows = activeEntraResult.recordset as {
        manager_user_id: string;
        member_user_id: string;
      }[];

      const currentSet = new Set(
        currentRelations.map((r) => `${r.managerUserId}:${r.memberUserId}`),
      );
      const activeEntraSet = new Set(
        activeEntraRows.map((r) => `${r.manager_user_id}:${r.member_user_id}`),
      );

      for (const row of activeEntraRows) {
        const key = `${row.manager_user_id}:${row.member_user_id}`;
        if (!currentSet.has(key)) {
          await transaction
            .request()
            .input("connectionId", sql.NVarChar(50), connectionId)
            .input("managerUserId", sql.NVarChar(100), row.manager_user_id)
            .input("memberUserId", sql.NVarChar(100), row.member_user_id)
            .input("asOfDate", sql.Date, new Date(asOfDate))
            .query(
              "UPDATE M_ORG_RELATION SET valid_to = @asOfDate " +
                "WHERE connection_id = @connectionId " +
                "AND manager_user_id = @managerUserId AND member_user_id = @memberUserId " +
                "AND source = 'entra' AND valid_to IS NULL",
            );
        }
      }

      // ケース3：currentRelationsに存在するが、DB上に現在有効なentra関係として
      // 存在しない組み合わせを新規追加する。
      for (const current of currentRelations) {
        const key = `${current.managerUserId}:${current.memberUserId}`;
        if (!activeEntraSet.has(key)) {
          await transaction
            .request()
            .input("connectionId", sql.NVarChar(50), connectionId)
            .input("managerUserId", sql.NVarChar(100), current.managerUserId)
            .input("memberUserId", sql.NVarChar(100), current.memberUserId)
            .input("asOfDate", sql.Date, new Date(asOfDate))
            .query(
              "INSERT INTO M_ORG_RELATION " +
                "(connection_id, manager_user_id, member_user_id, source, valid_from) " +
                "VALUES (@connectionId, @managerUserId, @memberUserId, 'entra', @asOfDate)",
            );
        }
      }

      await transaction.commit();
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  }
}
