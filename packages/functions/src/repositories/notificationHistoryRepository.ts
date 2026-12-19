/**
 * 通知送信履歴（T_NOTIFICATION_HISTORY）の永続化インターフェース。
 * 対応：infra/sql/006_notification_history.sql、人間判断整理
 *
 * 【設計方針】既存Repository群（oneOnOneScheduleRepository.ts等）と同様、
 * NotificationServiceが必要とする「重複確認」「履歴記録」だけに限定した
 * 最小限のメソッドのみを持つ。
 *
 * 【T_BATCH_LOGとの関係】既存のT_BATCH_LOG（バッチ実行・通知送信ログ）は
 * 変更しない。本Repositoryは、あくまでT_NOTIFICATION_HISTORY（重複抑止の
 * ための業務キー付き状態管理）のみを扱う。
 */
import sql from "mssql";

export type NotificationStatus = "SENT" | "FAILED";

export interface NotificationHistoryRecord {
  notificationType: string;
  recipientUserId: string;
  /** YYYY-MM-DD形式 */
  businessDate: string;
  status: NotificationStatus;
  sentAt: string;
}

export interface NotificationHistoryRepository {
  /**
   * 業務キー（notificationType + recipientUserId + businessDate）で
   * 既存の送信履歴が存在するかを確認する。存在すれば重複送信とみなす。
   */
  existsByBusinessKey(
    notificationType: string,
    recipientUserId: string,
    businessDate: string,
  ): Promise<boolean>;

  /**
   * 送信履歴を記録する。業務キーが既に存在する場合はUNIQUE制約違反となる
   * （並行実行時の最終防衛線。既存candidateRepository.insertSeedと同じ設計）。
   * 戻り値は記録が成功したかどうか（falseの場合はUNIQUE制約違反による重複）。
   * T_NOTIFICATION_HISTORY.connection_id（NOT NULL）へ保存する接続IDを受け取る。
   */
  insertHistory(record: NotificationHistoryRecord, connectionId: string): Promise<boolean>;
}

export class InMemoryNotificationHistoryRepository implements NotificationHistoryRepository {
  private records: NotificationHistoryRecord[] = [];

  async existsByBusinessKey(
    notificationType: string,
    recipientUserId: string,
    businessDate: string,
  ): Promise<boolean> {
    return this.records.some(
      (r) =>
        r.notificationType === notificationType &&
        r.recipientUserId === recipientUserId &&
        r.businessDate === businessDate,
    );
  }

  async insertHistory(record: NotificationHistoryRecord, _connectionId: string): Promise<boolean> {
    const duplicate = await this.existsByBusinessKey(
      record.notificationType,
      record.recipientUserId,
      record.businessDate,
    );
    if (duplicate) return false;
    this.records.push(record);
    return true;
  }

  /** テスト用：内部状態を全消去する */
  clear(): void {
    this.records = [];
  }
}

export class AzureSqlNotificationHistoryRepository implements NotificationHistoryRepository {
  constructor(private getPool: () => Promise<sql.ConnectionPool>) {}

  async existsByBusinessKey(
    notificationType: string,
    recipientUserId: string,
    businessDate: string,
  ): Promise<boolean> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("notificationType", sql.NVarChar(50), notificationType)
      .input("recipientUserId", sql.NVarChar(100), recipientUserId)
      .input("businessDate", sql.Date, new Date(businessDate))
      .query(
        "SELECT history_id FROM T_NOTIFICATION_HISTORY WHERE notification_type = @notificationType " +
          "AND recipient_user_id = @recipientUserId AND business_date = @businessDate",
      );
    return result.recordset.length > 0;
  }

  async insertHistory(record: NotificationHistoryRecord, connectionId: string): Promise<boolean> {
    const pool = await this.getPool();
    try {
      await pool
        .request()
        .input("connectionId", sql.NVarChar(50), connectionId)
        .input("notificationType", sql.NVarChar(50), record.notificationType)
        .input("recipientUserId", sql.NVarChar(100), record.recipientUserId)
        .input("businessDate", sql.Date, new Date(record.businessDate))
        .input("status", sql.NVarChar(20), record.status)
        .input("sentAt", sql.DateTime2, new Date(record.sentAt))
        .query(
          "INSERT INTO T_NOTIFICATION_HISTORY " +
            "(connection_id, notification_type, recipient_user_id, business_date, status, sent_at) " +
            "VALUES (@connectionId, @notificationType, @recipientUserId, @businessDate, @status, @sentAt)",
        );
      return true;
    } catch (err) {
      // UNIQUE制約違反（2627/2601）は「並行実行により既に記録済み」という
      // 正常な競合結果として扱う（既存candidateRepository.insertSeedと同じ設計）。
      // それ以外のエラーはそのまま伝播させる（握りつぶさない）。
      const sqlError = err as { number?: number };
      if (sqlError.number === 2627 || sqlError.number === 2601) {
        return false;
      }
      throw err;
    }
  }
}
