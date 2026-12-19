/**
 * manager向けAPI（B-6）のRepositoryのインメモリ実装（Connection境界付き）。
 * テスト・ローカル動作確認専用。本番ではlib/managerRepositories.tsのKysely実装を使う。
 *
 * 【Connection境界】Kysely実装と同じく、指定connectionId以外のデータは存在しないものとして扱う
 * （他Connectionの候補はfindById・findAllで返さず、更新しようとした場合はKysely実装と同じ
 * CandidateNotFoundInConnectionErrorを投げる）。
 * 既存のfunctions側インメモリ実装（候補の保持・有効期間の判定）をConnectionごとにそのまま使い、
 * 判定ロジックを二重に実装しない。
 */
import {
  InMemoryCandidateRepository,
  type CandidateRecord,
} from "@nicecatch/functions/repositories/candidateRepository";
import { InMemoryOrgRelationRepository } from "@nicecatch/functions/repositories/orgRelationRepository";
import type { CandidateComment } from "@nicecatch/shared";
import {
  CandidateNotFoundInConnectionError,
  type SelfScopedCandidateRepository,
} from "./kyselyCandidateRepository";
import type { ConnectionScopedCandidateCommentRepository } from "./kyselyCandidateCommentRepository";
import type { ConnectionScopedOrgRelationRepository } from "./kyselyOrgRelationRepository";
import type {
  ConnectionScopedOneOnOneScheduleRepository,
  OneOnOneScheduleRecord,
} from "./kyselyOneOnOneScheduleRepository";

export class InMemoryConnectionScopedCandidateRepository implements SelfScopedCandidateRepository {
  /** 候補の保持先。insertSeedの第5引数（connectionId）で候補のConnectionを指定する */
  readonly store = new InMemoryCandidateRepository();

  async findAll(connectionId: string): Promise<CandidateRecord[]> {
    return (await this.store.findAll()).filter((r) => r.connectionId === connectionId);
  }

  async findById(connectionId: string, candidateId: number): Promise<CandidateRecord | undefined> {
    const record = await this.store.findById(candidateId);
    return record?.connectionId === connectionId ? record : undefined;
  }

  async findByActorUserId(connectionId: string, actorUserId: string): Promise<CandidateRecord[]> {
    return (await this.store.findByActorUserId(actorUserId)).filter(
      (r) => r.connectionId === connectionId,
    );
  }

  async updateStatus(
    connectionId: string,
    candidateId: number,
    status: CandidateRecord["status"],
  ): Promise<void> {
    if (!(await this.findById(connectionId, candidateId))) {
      throw new CandidateNotFoundInConnectionError();
    }
    await this.store.updateStatus(candidateId, status);
  }

  // Kysely実装と同じく、全件更新できる場合だけ更新する（部分更新を残さない）。
  async updateStatusBulk(
    connectionId: string,
    candidateIds: readonly number[],
    status: CandidateRecord["status"],
  ): Promise<void> {
    const uniqueIds = [...new Set(candidateIds)];
    const targets = await Promise.all(uniqueIds.map((id) => this.findById(connectionId, id)));
    if (targets.some((record) => !record)) throw new CandidateNotFoundInConnectionError();
    for (const id of uniqueIds) {
      await this.store.updateStatus(id, status);
    }
  }

  async hideByManager(
    connectionId: string,
    candidateId: number,
    hideReasonType: NonNullable<CandidateRecord["hideReasonType"]>,
    hideReasonNote?: string,
  ): Promise<void> {
    if (!(await this.findById(connectionId, candidateId))) {
      throw new CandidateNotFoundInConnectionError();
    }
    await this.store.hideByManager(candidateId, hideReasonType, hideReasonNote);
  }

  /**
   * 本人操作（FR-606・FR-602）のインメモリ実装。
   *
   * functions側InMemoryCandidateRepositoryのfindByIdは、保持しているレコードの参照を
   * そのまま返す（コピーを返さない）。既存のupdateStatus・hideByManagerも同じレコード
   * 参照へ直接代入する形で実装されているため、ここでも同じ方針で更新する
   * （functions側のinterfaceを広げず、本人操作をweb側だけで完結させる）。
   */
  async hideBySelf(connectionId: string, candidateId: number): Promise<void> {
    const record = await this.findById(connectionId, candidateId);
    if (!record) throw new CandidateNotFoundInConnectionError();
    record.status = "hidden_by_self";
    record.hiddenBy = "self";
    // hideReasonType・hideReasonNoteはKysely実装と同じく触らない（管理者の入力を保持する）。
  }

  async unhideBySelf(connectionId: string, candidateId: number): Promise<void> {
    const record = await this.findById(connectionId, candidateId);
    if (!record) throw new CandidateNotFoundInConnectionError();
    record.status = "visible_to_manager";
    record.hiddenBy = undefined;
  }

  async updateSelfUseFlag(
    connectionId: string,
    candidateId: number,
    selfUseFlag: boolean,
  ): Promise<void> {
    const record = await this.findById(connectionId, candidateId);
    if (!record) throw new CandidateNotFoundInConnectionError();
    record.selfUseFlag = selfUseFlag;
  }

  /**
   * 本人による削除申請のインメモリ実装。
   * Kysely実装のWHERE4条件（connection_id / candidate_id / actor_user_id /
   * deleted_at IS NULL）と同じ判定を行い、同じ真偽値を返す。
   */
  async requestDeletionBySelf(
    connectionId: string,
    candidateId: number,
    selfUserId: string,
    deletedAtIso: string,
  ): Promise<boolean> {
    const record = await this.findById(connectionId, candidateId);
    if (!record) return false;
    if (record.actorUserId !== selfUserId) return false;
    if (record.deletedAt !== undefined) return false;
    record.deletedAt = deletedAtIso;
    record.deletedReason = "self_request";
    return true;
  }
}

/**
 * 候補コメント（FR-603・FR-403）のインメモリ実装。
 * Kysely実装と同じく、指定connectionId以外のコメントは存在しないものとして扱う。
 * created_atはDB側のDEFAULT sysutcdatetime()に相当する値を登録時に生成する。
 */
export class InMemoryConnectionScopedCandidateCommentRepository implements ConnectionScopedCandidateCommentRepository {
  private rows: {
    connectionId: string;
    candidateId: number;
    comment: CandidateComment;
  }[] = [];

  async findByCandidateIds(
    connectionId: string,
    candidateIds: readonly number[],
  ): Promise<Map<number, CandidateComment[]>> {
    const wanted = new Set(candidateIds);
    const result = new Map<number, CandidateComment[]>();
    for (const row of this.rows) {
      if (row.connectionId !== connectionId || !wanted.has(row.candidateId)) continue;
      const list = result.get(row.candidateId);
      if (list) list.push(row.comment);
      else result.set(row.candidateId, [row.comment]);
    }
    return result;
  }

  /** テスト間でデータを分離するためのリセット（InMemoryCandidateRepository.clearと同じ用途） */
  clear(): void {
    this.rows = [];
  }

  async insertComment(params: {
    connectionId: string;
    candidateId: number;
    authorType: CandidateComment["authorType"];
    authorUserId: string;
    commentText: string;
  }): Promise<void> {
    this.rows.push({
      connectionId: params.connectionId,
      candidateId: params.candidateId,
      comment: {
        authorType: params.authorType,
        authorAadObjectId: params.authorUserId,
        commentText: params.commentText,
        createdAt: new Date().toISOString(),
      },
    });
  }
}

/**
 * 1on1予定のインメモリ実装（テスト用）。Kysely実装と同じく、
 * 登録・取得の両方でconnectionIdの一致を条件にする（別Connectionの予定は返さない）。
 */
export class InMemoryConnectionScopedOneOnOneScheduleRepository implements ConnectionScopedOneOnOneScheduleRepository {
  private rows: {
    scheduleId: number;
    connectionId: string;
    managerUserId: string;
    scheduleDate: string;
  }[] = [];
  private nextId = 1;

  async insertSchedule(
    connectionId: string,
    managerUserId: string,
    scheduleDate: string,
  ): Promise<void> {
    this.rows.push({ scheduleId: this.nextId++, connectionId, managerUserId, scheduleDate });
  }

  async findSchedulesByManager(
    connectionId: string,
    managerUserId: string,
  ): Promise<OneOnOneScheduleRecord[]> {
    return (
      this.rows
        .filter((r) => r.connectionId === connectionId && r.managerUserId === managerUserId)
        // Kysely実装と同じ並び順（予定日の昇順）に揃える。
        .sort((a, b) =>
          a.scheduleDate < b.scheduleDate ? -1 : a.scheduleDate > b.scheduleDate ? 1 : 0,
        )
        .map((r) => ({ scheduleId: r.scheduleId, scheduleDate: r.scheduleDate }))
    );
  }

  /** テスト用：登録済みの全予定（Connectionを問わず）を返す */
  all(): readonly {
    scheduleId: number;
    connectionId: string;
    managerUserId: string;
    scheduleDate: string;
  }[] {
    return this.rows;
  }

  /** テスト用：内部状態を全消去する */
  clear(): void {
    this.rows = [];
    this.nextId = 1;
  }
}

export class InMemoryConnectionScopedOrgRelationRepository implements ConnectionScopedOrgRelationRepository {
  private readonly byConnection = new Map<string, InMemoryOrgRelationRepository>();

  /** 指定Connectionの関係の保持先（テスト用：add・clearで関係を投入・消去する） */
  forConnection(connectionId: string): InMemoryOrgRelationRepository {
    let repository = this.byConnection.get(connectionId);
    if (!repository) {
      repository = new InMemoryOrgRelationRepository();
      this.byConnection.set(connectionId, repository);
    }
    return repository;
  }

  async findMemberUserIds(
    connectionId: string,
    managerUserId: string,
    asOfDate: string,
  ): Promise<string[]> {
    return (
      (await this.byConnection.get(connectionId)?.findMemberUserIds(managerUserId, asOfDate)) ?? []
    );
  }

  /** テスト用：全Connectionの関係を消去する */
  clear(): void {
    this.byConnection.clear();
  }
}
