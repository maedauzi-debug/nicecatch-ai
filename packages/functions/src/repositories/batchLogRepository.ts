/**
 * バッチ実行ログ（T_BATCH_LOG）の永続化インターフェース。
 * 対応：基本設計書4.3節（JOB-00失敗時は後続を中止）。
 *
 * 【用途】JOB-00→JOB-01依存制御（方式B）専用。T_BATCH_LOGは設計書上
 * 「バッチ実行ログ・通知送信ログ」という汎用的な用途を持つテーブルだが、
 * 本Repositoryは今回の依存制御に必要な最小限の操作のみを提供する
 * （既存RepositoryのUserRepository・OrgRelationRepository等と同じ、
 * ユースケース直結の最小インターフェース、という設計方針を踏襲する）。
 *
 * 【状態遷移】running（開始時）→ success（正常終了時）/ failed（異常終了時）。
 * 各実行は1件のレコード（log_id）として記録され、開始時に発行されたlog_idを
 * 使って同一レコードを更新する（job_name + started_atでの特定はしない。
 * 同時刻・再実行時の誤更新を避けるため）。
 *
 * 【connection_id】T_BATCH_LOGはconnection_id列（NOT NULL・DEFAULTなし）を
 * 持つため、開始記録（startJobRun）と最新状態の参照（findLatestJobRunForBusinessDate）は
 * connectionIdを受け取る。log_idで更新する2メソッドは、log_idが単独で一意のため不要。
 */
import sql from "mssql";

export type BatchLogStatus = "success" | "failed" | "partial" | "running";

export interface BatchLogRepository {
  /**
   * バッチ実行の開始を記録する（status='running'）。
   * 生成されたlog_idを返す。以降のfinishJobRunSuccess/finishJobRunFailedは
   * このlog_idを使って同一レコードを更新する。
   */
  startJobRun(jobName: string, startedAt: string, connectionId: string): Promise<number>;

  /**
   * 指定log_idのレコードを正常終了（status='success'）として更新する。
   * 対象のlog_idが存在しない場合はエラーとする（異常として扱う。
   * 存在しないレコードへの更新が「成功」として握りつぶされると、
   * JOB-01依存制御の前提が崩れるため）。
   */
  finishJobRunSuccess(logId: number, finishedAt: string): Promise<void>;

  /**
   * 指定log_idのレコードを異常終了（status='failed'）として更新する。
   * finishJobRunSuccessと同様、対象のlog_idが存在しない場合はエラーとする。
   */
  finishJobRunFailed(logId: number, finishedAt: string, errorMessage: string): Promise<void>;

  /**
   * 指定したUTC範囲（通常はJSTの暦日1日分をUTCへ変換した範囲）における、
   * 指定JOBの最新の実行状態を返す。該当レコードがなければundefined。
   * 「最新」はstarted_atではなくlog_id（IDENTITY、挿入順を厳密に保証する）で
   * 判定する。
   * 対象は指定したconnectionIdのレコードのみ。
   */
  findLatestJobRunForBusinessDate(
    jobName: string,
    utcStart: string,
    utcEnd: string,
    connectionId: string,
  ): Promise<BatchLogStatus | undefined>;
}

interface InMemoryRecord {
  logId: number;
  jobName: string;
  connectionId: string;
  startedAt: string;
  finishedAt: string | null;
  status: BatchLogStatus;
  errorMessage: string | null;
}

/**
 * インメモリ実装。テスト・ローカル動作確認専用。本番では使わない。
 */
export class InMemoryBatchLogRepository implements BatchLogRepository {
  private records: InMemoryRecord[] = [];
  private nextLogId = 1;

  async startJobRun(jobName: string, startedAt: string, connectionId: string): Promise<number> {
    const logId = this.nextLogId++;
    this.records.push({
      logId,
      jobName,
      connectionId,
      startedAt,
      finishedAt: null,
      status: "running",
      errorMessage: null,
    });
    return logId;
  }

  async finishJobRunSuccess(logId: number, finishedAt: string): Promise<void> {
    const record = this.records.find((r) => r.logId === logId);
    if (!record) {
      throw new Error(`T_BATCH_LOG: log_id=${logId} のレコードが見つかりません（SUCCESS更新）`);
    }
    record.finishedAt = finishedAt;
    record.status = "success";
  }

  async finishJobRunFailed(logId: number, finishedAt: string, errorMessage: string): Promise<void> {
    const record = this.records.find((r) => r.logId === logId);
    if (!record) {
      throw new Error(`T_BATCH_LOG: log_id=${logId} のレコードが見つかりません（FAILED更新）`);
    }
    record.finishedAt = finishedAt;
    record.status = "failed";
    record.errorMessage = errorMessage;
  }

  async findLatestJobRunForBusinessDate(
    jobName: string,
    utcStart: string,
    utcEnd: string,
    connectionId: string,
  ): Promise<BatchLogStatus | undefined> {
    const startMs = new Date(utcStart).getTime();
    const endMs = new Date(utcEnd).getTime();

    const candidates = this.records.filter((r) => {
      if (r.jobName !== jobName) return false;
      if (r.connectionId !== connectionId) return false;
      const startedAtMs = new Date(r.startedAt).getTime();
      return startedAtMs >= startMs && startedAtMs < endMs;
    });

    if (candidates.length === 0) return undefined;

    // log_id DESC相当（最も大きいlogIdが最新）
    const latest = candidates.reduce((a, b) => (b.logId > a.logId ? b : a));
    return latest.status;
  }

  /** テスト用：内部状態を全消去する */
  clear(): void {
    this.records = [];
    this.nextLogId = 1;
  }
}

/**
 * Azure SQL実装（T_BATCH_LOG）。
 * 対応：infra/sql/001_init_schema.sqlのT_BATCH_LOG定義、
 * infra/sql/008_batch_log_running_status.sqlのstatus='running'追加。
 * 既存Repository（AzureSqlUserRepository等）と同じ設計パターンを踏襲する。
 */
export class AzureSqlBatchLogRepository implements BatchLogRepository {
  constructor(private getPool: () => Promise<sql.ConnectionPool>) {}

  async startJobRun(jobName: string, startedAt: string, connectionId: string): Promise<number> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("jobName", sql.NVarChar(30), jobName)
      .input("connectionId", sql.NVarChar(50), connectionId)
      .input("startedAt", sql.DateTime2, new Date(startedAt))
      .query(
        "INSERT INTO T_BATCH_LOG (job_name, connection_id, started_at, status) " +
          "OUTPUT INSERTED.log_id " +
          "VALUES (@jobName, @connectionId, @startedAt, 'running');",
      );

    const row = result.recordset[0] as { log_id: number } | undefined;
    if (!row) {
      throw new Error(
        `T_BATCH_LOG: job_name=${jobName} のRUNNING記録に失敗しました（log_id未取得）`,
      );
    }
    return row.log_id;
  }

  async finishJobRunSuccess(logId: number, finishedAt: string): Promise<void> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("logId", sql.BigInt, logId)
      .input("finishedAt", sql.DateTime2, new Date(finishedAt))
      .query(
        "UPDATE T_BATCH_LOG SET finished_at = @finishedAt, status = 'success' " +
          "WHERE log_id = @logId;",
      );

    if (result.rowsAffected[0] === 0) {
      throw new Error(`T_BATCH_LOG: log_id=${logId} のレコードが見つかりません（SUCCESS更新）`);
    }
  }

  async finishJobRunFailed(logId: number, finishedAt: string, errorMessage: string): Promise<void> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("logId", sql.BigInt, logId)
      .input("finishedAt", sql.DateTime2, new Date(finishedAt))
      .input("errorMessage", sql.NVarChar(1000), errorMessage)
      .query(
        "UPDATE T_BATCH_LOG SET finished_at = @finishedAt, status = 'failed', " +
          "error_message = @errorMessage WHERE log_id = @logId;",
      );

    if (result.rowsAffected[0] === 0) {
      throw new Error(`T_BATCH_LOG: log_id=${logId} のレコードが見つかりません（FAILED更新）`);
    }
  }

  async findLatestJobRunForBusinessDate(
    jobName: string,
    utcStart: string,
    utcEnd: string,
    connectionId: string,
  ): Promise<BatchLogStatus | undefined> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("jobName", sql.NVarChar(30), jobName)
      .input("connectionId", sql.NVarChar(50), connectionId)
      .input("utcStart", sql.DateTime2, new Date(utcStart))
      .input("utcEnd", sql.DateTime2, new Date(utcEnd))
      .query(
        "SELECT TOP 1 status FROM T_BATCH_LOG " +
          "WHERE job_name = @jobName AND connection_id = @connectionId " +
          "AND started_at >= @utcStart AND started_at < @utcEnd " +
          "ORDER BY log_id DESC;",
      );

    const row = result.recordset[0] as { status: BatchLogStatus } | undefined;
    return row?.status;
  }
}
