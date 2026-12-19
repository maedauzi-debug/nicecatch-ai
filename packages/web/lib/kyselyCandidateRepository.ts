/**
 * 候補Repository（Connection境界付き、Web用・Kysely実装）。Web Track B-4。
 *
 * 【Connection境界】すべての検索・更新に `connection_id = @connectionId` を付ける。
 * 候補の相手（T_CANDIDATE_COUNTERPART）も同じconnection_idで絞り込む。connectionIdは
 * サーバー側で解決した値（lib/connectionContext.tsのConnectionコンテキスト）だけを渡すこと
 * （既存のRouteへの組み込みはB-5で行う。現時点ではどのRouteからも使われていない）。
 *
 * 【行→CandidateRecordの変換】functions側AzureSqlCandidateRepository.rowToRecordと同じ対応に
 * そろえる（actorDisplayName・sourceTextは列が存在しないため空文字）。candidate_idはbigintの
 * ため、ドライバーが文字列で返す場合に備えて数値へ変換する。
 */
import type { Kysely, Selectable } from "kysely";
import type {
  CandidateRecord,
  ConnectionScopedCandidateRepository,
} from "@nicecatch/functions/repositories/candidateRepository";
import type { WebDatabase } from "./db";

type CandidateRow = Selectable<WebDatabase["T_CANDIDATE"]>;

/**
 * IN句1回あたりの件数上限（SQL Serverのパラメータ上限2100未満）。
 * 候補の相手の取得（toRecords）と、一括更新（updateStatusBulk）で共通に使う。
 */
const IN_CLAUSE_BATCH_SIZE = 1000;

export class CandidateNotFoundInConnectionError extends Error {
  constructor() {
    super("指定された候補は、このConnectionに存在しません");
    this.name = "CandidateNotFoundInConnectionError";
  }
}

/**
 * 本人操作（FR-606の非表示・解除、FR-602の振り返りフラグ）を追加した
 * Connection境界付きRepository。
 *
 * 【なぜ別interfaceか】ConnectionScopedCandidateRepository（functions側）は管理者API用に
 * 定義されたもので、JOB側の実装からも参照される。本人操作は管理者APIとは独立した要件
 * （FR-602・FR-606）であり、functions側のinterfaceを広げるとJOB側の実装にも影響する。
 * 既存のConnectionScopedOrgRelationRepositoryに
 * そろえ、web側で拡張interfaceとして定義する。
 */
export interface SelfScopedCandidateRepository extends ConnectionScopedCandidateRepository {
  /** FR-606：本人が「上司に共有しない」を操作したときの永続化 */
  hideBySelf(connectionId: string, candidateId: number): Promise<void>;
  /** FR-606：本人が自分の非表示を解除したときの永続化 */
  unhideBySelf(connectionId: string, candidateId: number): Promise<void>;
  /** FR-602：本人の「振り返りに使う」フラグの永続化 */
  updateSelfUseFlag(connectionId: string, candidateId: number, selfUseFlag: boolean): Promise<void>;
  /**
   * FR-604：本人による削除申請（即時の論理削除）。
   * 更新できた場合はtrue、対象が無い（存在しない／別Connection／本人以外／既に
   * 論理削除済み）場合はfalseを返す。例外ではなく真偽値で返すのは、呼び出し側が
   * 「存在しない」と「既に申請済み」を同じ404として扱い、情報を漏らさないため。
   */
  requestDeletionBySelf(
    connectionId: string,
    candidateId: number,
    selfUserId: string,
    deletedAtIso: string,
  ): Promise<boolean>;
}

export class KyselyCandidateRepository implements SelfScopedCandidateRepository {
  constructor(private readonly db: Kysely<WebDatabase>) {}

  async findAll(connectionId: string): Promise<CandidateRecord[]> {
    const rows = await this.db
      .selectFrom("T_CANDIDATE")
      .selectAll()
      .where("connection_id", "=", connectionId)
      .execute();
    return this.toRecords(connectionId, rows);
  }

  async findById(connectionId: string, candidateId: number): Promise<CandidateRecord | undefined> {
    const row = await this.db
      .selectFrom("T_CANDIDATE")
      .selectAll()
      .where("connection_id", "=", connectionId)
      .where("candidate_id", "=", candidateId)
      .executeTakeFirst();
    if (!row) return undefined;
    const [record] = await this.toRecords(connectionId, [row]);
    return record;
  }

  async findByActorUserId(connectionId: string, actorUserId: string): Promise<CandidateRecord[]> {
    const rows = await this.db
      .selectFrom("T_CANDIDATE")
      .selectAll()
      .where("connection_id", "=", connectionId)
      .where("actor_user_id", "=", actorUserId)
      .execute();
    return this.toRecords(connectionId, rows);
  }

  async updateStatus(
    connectionId: string,
    candidateId: number,
    status: CandidateRecord["status"],
  ): Promise<void> {
    const result = await this.db
      .updateTable("T_CANDIDATE")
      .set({ status })
      .where("connection_id", "=", connectionId)
      .where("candidate_id", "=", candidateId)
      .executeTakeFirst();
    if (Number(result.numUpdatedRows) === 0) throw new CandidateNotFoundInConnectionError();
  }

  /**
   * 複数候補のstatusを一括更新する。
   *
   * 【なぜ1文か】候補ごとにUPDATEを繰り返すと、途中で失敗したときに、それまでの更新だけが
   * 確定した状態（部分更新）が残る。`candidate_id IN (...)` の1文にすれば、SQL Server側で
   * 単一ステートメントとして原子的に処理される。
   *
   * 【全件更新の確認】事前検証（authorizeManagerForCandidates）の後にJOB-07/08等が行を
   * 削除すると、IN句に含めたIDの一部だけが更新されうる。そのため更新件数を検証し、
   * 重複を除いた指定件数と一致しない場合はCandidateNotFoundInConnectionErrorを投げる。
   * 一致しなかった更新を確定させないため、この検証はトランザクション内で行う（下記参照）。
   *
   * 【トランザクション】常にトランザクション内で実行する。1文で済む場合も、上記の件数検証で
   * 不一致を検出したときにROLLBACKするために必要。IN句の上限（IN_CLAUSE_BATCH_SIZE）を
   * 超える場合は複数文に分割するが、同じトランザクション内で実行するため、
   * 「一部のバッチだけ確定する」状態にはならない。
   *
   * 【Connection境界】分割後のどのUPDATEにも `connection_id = @connectionId` を付ける。
   */
  async updateStatusBulk(
    connectionId: string,
    candidateIds: readonly number[],
    status: CandidateRecord["status"],
  ): Promise<void> {
    const uniqueIds = [...new Set(candidateIds)];
    if (uniqueIds.length === 0) return;

    const batches: number[][] = [];
    for (let i = 0; i < uniqueIds.length; i += IN_CLAUSE_BATCH_SIZE) {
      batches.push(uniqueIds.slice(i, i + IN_CLAUSE_BATCH_SIZE));
    }

    await this.db.transaction().execute(async (trx) => {
      let updated = 0;
      for (const batch of batches) {
        const result = await trx
          .updateTable("T_CANDIDATE")
          .set({ status })
          .where("connection_id", "=", connectionId)
          .where("candidate_id", "in", batch)
          .executeTakeFirst();
        updated += Number(result.numUpdatedRows);
      }
      // 指定した候補の一部しか更新できなかった場合、例外でトランザクション全体を破棄する。
      if (updated !== uniqueIds.length) throw new CandidateNotFoundInConnectionError();
    });
  }

  async hideByManager(
    connectionId: string,
    candidateId: number,
    hideReasonType: NonNullable<CandidateRecord["hideReasonType"]>,
    hideReasonNote?: string,
  ): Promise<void> {
    const result = await this.db
      .updateTable("T_CANDIDATE")
      .set({
        status: "hidden_by_manager",
        hide_reason_type: hideReasonType,
        hide_reason_note: hideReasonNote ?? null,
        hidden_by: "manager",
      })
      .where("connection_id", "=", connectionId)
      .where("candidate_id", "=", candidateId)
      .executeTakeFirst();
    if (Number(result.numUpdatedRows) === 0) throw new CandidateNotFoundInConnectionError();
  }

  /**
   * FR-606：本人による非表示。statusをhidden_by_selfへ、hidden_byを'self'へ更新する。
   *
   * 【hide_reason_type・hide_reason_noteを更新しない理由】本人の非表示に理由入力は不要
   * （基本設計書SC-04 操作①「理由入力は任意」）であり、これらの列は管理者が入力した
   * 非表示理由（FR-404で必須・FR-408で本人に非公開）を保持する列である。本人操作で
   * 書き換えると、管理者の入力内容を本人操作が上書きしてしまうため触らない。
   *
   * 【遷移元の検証はRoute側で行う】どのstatusから遷移できるかは要件・設計の判断を伴う
   * ため、SQLのWHERE条件には入れずRoute側（app/api/self/_shared.ts）で検証する。
   * Repositoryは「このConnectionに存在する候補を更新する」ことだけを保証する。
   */
  async hideBySelf(connectionId: string, candidateId: number): Promise<void> {
    const result = await this.db
      .updateTable("T_CANDIDATE")
      .set({ status: "hidden_by_self", hidden_by: "self" })
      .where("connection_id", "=", connectionId)
      .where("candidate_id", "=", candidateId)
      .executeTakeFirst();
    if (Number(result.numUpdatedRows) === 0) throw new CandidateNotFoundInConnectionError();
  }

  /**
   * FR-606：本人による非表示の解除。基本設計書2.2節の遷移（hidden_by_self → 本人が解除
   * → visible_to_manager）に従う。hidden_byはNULLへ戻す（誰も非表示にしていない状態）。
   *
   * 【採用済みへは戻さない】解除後は、元のstatusがadoptedであってもvisible_to_managerと
   * する。採用は管理者の判断であり、本人の解除操作でそれを復元するのは本人操作の範囲を
   * 超えるため（遷移先は指示により確定）。
   */
  async unhideBySelf(connectionId: string, candidateId: number): Promise<void> {
    const result = await this.db
      .updateTable("T_CANDIDATE")
      .set({ status: "visible_to_manager", hidden_by: null })
      .where("connection_id", "=", connectionId)
      .where("candidate_id", "=", candidateId)
      .executeTakeFirst();
    if (Number(result.numUpdatedRows) === 0) throw new CandidateNotFoundInConnectionError();
  }

  /** FR-602：本人の「振り返りに使う」フラグ。statusは変更しない */
  async updateSelfUseFlag(
    connectionId: string,
    candidateId: number,
    selfUseFlag: boolean,
  ): Promise<void> {
    const result = await this.db
      .updateTable("T_CANDIDATE")
      .set({ self_use_flag: selfUseFlag })
      .where("connection_id", "=", connectionId)
      .where("candidate_id", "=", candidateId)
      .executeTakeFirst();
    if (Number(result.numUpdatedRows) === 0) throw new CandidateNotFoundInConnectionError();
  }

  /**
   * FR-604：本人による削除申請。基本設計書6.4節「本人による削除申請（FR-604）：
   * 即時に論理削除し、7営業日以内に物理削除」に従い、ここでは deleted_at を設定する
   * （物理削除はJOB-08の経路②が行う）。
   *
   * 【このメソッドがWeb側で deleted_at を書き込む唯一の経路】WHEREに4条件すべてを
   * 含めることで、DBの列単位UPDATE権限だけでは防げない操作をアプリ側で封じている。
   *   connection_id      … 他Connectionの候補を更新できない
   *   candidate_id       … 対象を1件に限定する
   *   actor_user_id      … 本人以外の候補を更新できない（値はセッション由来のm_user_id）
   *   deleted_at IS NULL … 既に論理削除済みの行を再更新できない
   *                        （＝deleted_atを上書きして保持期限を延ばせない）
   *
   * 【deleted_reasonはサーバー側固定】クライアントから値を受け取らず 'self_request' を
   * 直接書く。deleted_atもサーバー側で決めた時刻のみを使う。
   *
   * 【statusは変更しない】JOB-07の論理削除（softDeleteByActorUserId）と同じ方針
   *。可視性は deleted_at の条件で担保する。
   */
  async requestDeletionBySelf(
    connectionId: string,
    candidateId: number,
    selfUserId: string,
    deletedAtIso: string,
  ): Promise<boolean> {
    const result = await this.db
      .updateTable("T_CANDIDATE")
      .set({ deleted_at: new Date(deletedAtIso), deleted_reason: "self_request" })
      .where("connection_id", "=", connectionId)
      .where("candidate_id", "=", candidateId)
      .where("actor_user_id", "=", selfUserId)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  }

  /** 候補の相手を同じConnectionの中からまとめて取得し、CandidateRecordへ変換する */
  private async toRecords(
    connectionId: string,
    rows: readonly CandidateRow[],
  ): Promise<CandidateRecord[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => Number(r.candidate_id));
    const counterparts = new Map<number, string[]>();
    for (let i = 0; i < ids.length; i += IN_CLAUSE_BATCH_SIZE) {
      const batch = ids.slice(i, i + IN_CLAUSE_BATCH_SIZE);
      const cps = await this.db
        .selectFrom("T_CANDIDATE_COUNTERPART")
        .select(["candidate_id", "user_id"])
        .where("connection_id", "=", connectionId)
        .where("candidate_id", "in", batch)
        .execute();
      for (const cp of cps) {
        const id = Number(cp.candidate_id);
        const list = counterparts.get(id);
        if (list) list.push(cp.user_id);
        else counterparts.set(id, [cp.user_id]);
      }
    }
    return rows.map((row) => rowToRecord(row, counterparts.get(Number(row.candidate_id)) ?? []));
  }
}

function rowToRecord(row: CandidateRow, counterpartUserIds: string[]): CandidateRecord {
  return {
    candidateId: Number(row.candidate_id),
    teamId: row.team_id,
    channelId: row.channel_id,
    messageId: row.message_id,
    parentMessageId: row.parent_message_id ?? undefined,
    signalType: row.signal_type,
    actorUserId: row.actor_user_id,
    actorDisplayName: "", // T_CANDIDATEに列がない（functions側rowToRecordと同じ）
    counterpartUserIds,
    messageDate: row.message_date.toISOString(),
    detectedAt: row.detected_at.toISOString(),
    selfReviewDeadline: row.self_review_deadline.toISOString(),
    sourceText: "", // T_CANDIDATEに対応する列がない（functions側rowToRecordと同じ）
    actionDetail: row.action_detail ?? "",
    summary: row.summary ?? "",
    evidenceText: row.evidence_text ?? "",
    categories: row.categories ? (JSON.parse(row.categories) as string[]) : [],
    confidence: row.confidence as CandidateRecord["confidence"],
    knowledgeCandidate: row.knowledge_candidate,
    suggestedQuestions: row.suggested_questions
      ? (JSON.parse(row.suggested_questions) as string[])
      : [],
    selfUseFlag: row.self_use_flag,
    status: row.status as CandidateRecord["status"],
    hideReasonType: row.hide_reason_type ?? undefined,
    hideReasonNote: row.hide_reason_note ?? undefined,
    hiddenBy: (row.hidden_by as CandidateRecord["hiddenBy"] | null) ?? undefined,
    deletedAt: row.deleted_at?.toISOString(),
    deletedReason: (row.deleted_reason as CandidateRecord["deletedReason"] | null) ?? undefined,
    connectionId: row.connection_id,
  };
}
