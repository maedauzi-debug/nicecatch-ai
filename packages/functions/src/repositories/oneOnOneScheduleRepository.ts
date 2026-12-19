/**
 * 1on1予定（T_ONE_ON_ONE_SCHEDULE）の永続化インターフェース。
 * 対応：基本設計書 JOB-06節、人間判断整理
 *
 * 【設計方針】JOB-06中核バッチが必要とする「翌日に1on1予定がある管理者IDの取得」
 * だけに限定した、最小限のメソッドのみを持つ。登録・編集・削除等のCRUD全体は、
 * 別途仕様確定後に追加する（今回のスコープ外）。
 *
 * 【本番実装】AzureSqlOneOnOneScheduleRepositoryを提供する（下記）。
 * インメモリ実装（InMemoryOneOnOneScheduleRepository）はテスト・ローカル確認用として
 * 引き続き提供する。両者は同じinterfaceを実装する。
 */
import sql from "mssql";
export interface OneOnOneSchedule {
  scheduleId: number;
  managerUserId: string;
  /** YYYY-MM-DD形式 */
  scheduleDate: string;
  /**
   * T_ONE_ON_ONE_SCHEDULE.connection_id。InMemory実装で、connectionId
   * なしで登録された予定（insertScheduleの第3引数省略時）は未設定となる。
   */
  connectionId?: string;
}

/**
 * 1on1予定がある管理者と、その予定のConnection。
 * FK_ONE_ON_ONE_SCHEDULE_MANAGER（connection_id, manager_user_id → M_USER）により、
 * 両者の組み合わせはM_USERに実在する。connectionIdが未設定の場合（InMemory実装で
 * Connectionなしに登録された予定のみ）、呼び出し側はConnectionを推測しないこと。
 */
export interface ScheduledManager {
  managerUserId: string;
  connectionId: string | undefined;
}

export interface OneOnOneScheduleRepository {
  /**
   * 指定した日付に1on1予定がある管理者を、予定のconnection_idと組にして返す
   * （(connectionId, managerUserId)で重複除去済み）。
   * JOB-06が「翌日」を判定する際に、この日付として翌日の日付を渡す想定。
   * JOB-06は、通知履歴・メールアドレス取得のConnectionとしてconnectionIdを使う。
   */
  findManagersByScheduleDate(scheduleDate: string): Promise<ScheduledManager[]>;

  /**
   * 管理者による1on1予定の登録。
   * 保存するのはmanagerUserId・scheduleDateのみ（既存004migrationの人間判断を維持）。
   * 対象メンバーは画面入力項目として扱うが、DBには保存しない（Q1=B確定）。
   * 同一管理者・同一日の複数登録を許可する（UNIQUE制約を追加しない。Q2=A確定）。
   * T_ONE_ON_ONE_SCHEDULE.connection_id（NOT NULL）へ保存する接続IDを受け取る。
   */
  insertSchedule(managerUserId: string, scheduleDate: string, connectionId: string): Promise<void>;
}

/** (connectionId, managerUserId)の組で重複除去する（同一管理者・同一日の複数予定を許可しているため） */
function dedupeScheduledManagers(managers: readonly ScheduledManager[]): ScheduledManager[] {
  const seen = new Map<string, ScheduledManager>();
  for (const m of managers) {
    seen.set(`${m.connectionId ?? ""}\u0000${m.managerUserId}`, m);
  }
  return [...seen.values()];
}

export class InMemoryOneOnOneScheduleRepository implements OneOnOneScheduleRepository {
  private schedules: OneOnOneSchedule[] = [];
  private nextId = 1;

  async findManagersByScheduleDate(scheduleDate: string): Promise<ScheduledManager[]> {
    return dedupeScheduledManagers(
      this.schedules
        .filter((s) => s.scheduleDate === scheduleDate)
        .map((s) => ({ managerUserId: s.managerUserId, connectionId: s.connectionId })),
    );
  }

  /** テスト用：1on1予定を追加する（登録APIが未実装のため、テスト専用の投入手段） */
  add(schedule: Omit<OneOnOneSchedule, "scheduleId">): void {
    this.schedules.push({ ...schedule, scheduleId: this.nextId++ });
  }

  // connectionIdは省略可能のまま保持する（既存の2引数呼び出しを維持するため）。
  async insertSchedule(
    managerUserId: string,
    scheduleDate: string,
    connectionId?: string,
  ): Promise<void> {
    this.schedules.push({ scheduleId: this.nextId++, managerUserId, scheduleDate, connectionId });
  }

  /** テスト用：内部状態を全消去する */
  clear(): void {
    this.schedules = [];
    this.nextId = 1;
  }
}

/**
 * Azure SQL実装（T_ONE_ON_ONE_SCHEDULE）。
 * 対応：infra/sql/004_one_on_one_schedule.sqlのT_ONE_ON_ONE_SCHEDULEテーブル定義。
 * AzureSqlUserRepository・AzureSqlTargetChannelRepository（既存実装）と
 * 同じ設計パターンを踏襲する。
 */
export class AzureSqlOneOnOneScheduleRepository implements OneOnOneScheduleRepository {
  constructor(private getPool: () => Promise<sql.ConnectionPool>) {}

  async findManagersByScheduleDate(scheduleDate: string): Promise<ScheduledManager[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("scheduleDate", sql.Date, new Date(scheduleDate))
      .query(
        "SELECT connection_id, manager_user_id FROM T_ONE_ON_ONE_SCHEDULE " +
          "WHERE schedule_date = @scheduleDate",
      );

    return dedupeScheduledManagers(
      (result.recordset as { connection_id: string; manager_user_id: string }[]).map((row) => ({
        managerUserId: row.manager_user_id,
        connectionId: row.connection_id,
      })),
    );
  }

  async insertSchedule(
    managerUserId: string,
    scheduleDate: string,
    connectionId: string,
  ): Promise<void> {
    const pool = await this.getPool();
    await pool
      .request()
      .input("connectionId", sql.NVarChar(50), connectionId)
      .input("managerUserId", sql.NVarChar(100), managerUserId)
      .input("scheduleDate", sql.Date, new Date(scheduleDate))
      .query(
        "INSERT INTO T_ONE_ON_ONE_SCHEDULE (connection_id, manager_user_id, schedule_date) " +
          "VALUES (@connectionId, @managerUserId, @scheduleDate)",
      );
  }
}
