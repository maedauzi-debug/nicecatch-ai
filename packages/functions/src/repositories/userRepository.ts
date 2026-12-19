/**
 * ユーザーマスタ（M_USER）の永続化インターフェース。
 * 対応：要件定義書 FR-107・FR-608、基本設計書 6.2節（M_USER）
 *
 * 【設計方針】JOB-00によるM_USERへの書き込み、およびJOB-07が必要とする退職者
 * （account_enabled=false）の検知・取得に限定する。orgRelationRepository.tsと
 * 同様、汎用的なCRUDメソッド（findAll等）は持たず、ユースケースに直結した
 * 最小限のメソッドのみを持つ。
 *
 * 【本番実装】AzureSqlUserRepositoryを提供する（下記）。
 * インメモリ実装（InMemoryUserRepository）はテスト・ローカル確認用として
 * 引き続き提供する。両者は同じinterfaceを実装する。
 */
import sql from "mssql";

/** Entra IDから取得したユーザー情報（同期日時を除く）。M_USERの5項目に対応する */
export interface EntraUserRecord {
  userId: string;
  displayName: string;
  isGuest: boolean;
  accountEnabled: boolean;
  /**
   * Entra IDのmail属性。
   * 全ユーザーに必ず設定されているとは限らないため、null許容。Graph APIの
   * レスポンスでmailが未設定の場合はnullとして扱う。
   */
  mail: string | null;
}

/** M_USERの1レコード（synced_atを含む完全な形） */
export interface UserRecord extends EntraUserRecord {
  syncedAt: string;
}

export interface UserRepository {
  /**
   * Entra IDから取得した1ユーザー情報をM_USERへ反映する。
   * userIdで存在チェックし、存在すれば更新・存在しなければ新規作成する（冪等）。
   * synced_atは呼び出し元（JOB-00）が渡した値をそのまま使う。Repository内部で
   * new Date()等による時刻生成は行わない（既存Repository全体の規約：時刻は常に
   * 呼び出し元から明示的に受け取る。candidateRepository.insertSeedのdetectedAt等と同様）。
   */
  upsertUser(user: EntraUserRecord, syncedAt: string, connectionId: string): Promise<void>;

  /** JOB-07向け：account_enabled=falseとなっているユーザーのuserId一覧を返す */
  findDisabledUserIds(): Promise<string[]>;

  /**
   * JOB-04/JOB-06向け：
   * 指定したuserIdのmailを返す。ユーザーが存在しない、またはmailが未設定の場合はnullを返す。
   * M_USERの主キー（connection_id, user_id）でユーザーを特定する。
   * 通知履歴に書き込むconnectionIdと同じ値を渡すこと。
   */
  findMailByUserId(userId: string, connectionId: string): Promise<string | null>;

  /**
   * JOB-01向け：
   * is_guest=trueとなっているユーザーのuserId一覧を返す。
   * JOB-00（upsertUser）が同期したM_USER.is_guestをそのまま参照するのみで、
   * Graph APIへの新たな問い合わせは行わない（既存の責務分担：ユーザー情報同期は
   * JOB-00、参照はJOB-01、を維持する。基本設計書4.2節「処理6：ゲスト除外」の
   * 「M_USER.is_guestを参照して判定する」という記述に対応する）。
   * findDisabledUserIdsと同じ設計パターン（条件付きSELECT、userId一覧を返す）を踏襲する。
   */
  findGuestUserIds(): Promise<string[]>;
}

/**
 * インメモリ実装。テスト・ローカル動作確認専用。本番では使わない。
 */
export class InMemoryUserRepository implements UserRepository {
  private users = new Map<string, UserRecord>();

  // connectionIdはインターフェースへの追従のみ。InMemory実装はユーザーを
  // userIdだけで保持しており、Connection単位の分離はこの段階では行わない。
  async upsertUser(user: EntraUserRecord, syncedAt: string, _connectionId: string): Promise<void> {
    this.users.set(user.userId, { ...user, syncedAt });
  }

  async findDisabledUserIds(): Promise<string[]> {
    return [...this.users.values()].filter((u) => !u.accountEnabled).map((u) => u.userId);
  }

  // connectionIdはインターフェースへの追従のみ（upsertUserと同じく、
  // InMemory実装はユーザーをuserIdだけで保持している）。
  async findMailByUserId(userId: string, _connectionId: string): Promise<string | null> {
    return this.users.get(userId)?.mail ?? null;
  }

  async findGuestUserIds(): Promise<string[]> {
    return [...this.users.values()].filter((u) => u.isGuest).map((u) => u.userId);
  }

  /** テスト用：内部状態を全消去する */
  clear(): void {
    this.users.clear();
  }
}

/**
 * Azure SQL実装（M_USER）。
 * 対応：infra/sql/001_init_schema.sqlのM_USERテーブル定義。
 * AzureSqlChannelFetchStatusRepository（既存実装）と同じ設計パターンを踏襲する。
 */
export class AzureSqlUserRepository implements UserRepository {
  constructor(private getPool: () => Promise<sql.ConnectionPool>) {}

  // M_USER.connection_id（NOT NULL・DEFAULTなし）のため、新規INSERT経路
  // （WHEN NOT MATCHED）にconnection_idを追加した。MATCHED（UPDATE）経路と、
  // ON句（user_idのみ）は変更していない。
  async upsertUser(user: EntraUserRecord, syncedAt: string, connectionId: string): Promise<void> {
    const pool = await this.getPool();
    await pool
      .request()
      .input("connectionId", sql.NVarChar(50), connectionId)
      .input("userId", sql.NVarChar(100), user.userId)
      .input("displayName", sql.NVarChar(200), user.displayName)
      .input("isGuest", sql.Bit, user.isGuest)
      .input("accountEnabled", sql.Bit, user.accountEnabled)
      .input("mail", sql.NVarChar(320), user.mail)
      .input("syncedAt", sql.DateTime2, new Date(syncedAt))
      .query(
        "MERGE M_USER AS target " +
          "USING (SELECT @userId AS user_id) AS source " +
          "ON target.user_id = source.user_id " +
          "WHEN MATCHED THEN UPDATE SET " +
          "display_name = @displayName, is_guest = @isGuest, " +
          "account_enabled = @accountEnabled, mail = @mail, synced_at = @syncedAt " +
          "WHEN NOT MATCHED THEN INSERT (connection_id, user_id, display_name, is_guest, account_enabled, mail, synced_at) " +
          "VALUES (@connectionId, @userId, @displayName, @isGuest, @accountEnabled, @mail, @syncedAt);",
      );
  }

  async findDisabledUserIds(): Promise<string[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .query("SELECT user_id FROM M_USER WHERE account_enabled = 0");

    return (result.recordset as { user_id: string }[]).map((row) => row.user_id);
  }

  async findMailByUserId(userId: string, connectionId: string): Promise<string | null> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("connectionId", sql.NVarChar(50), connectionId)
      .input("userId", sql.NVarChar(100), userId)
      .query("SELECT mail FROM M_USER WHERE connection_id = @connectionId AND user_id = @userId");
    const row = result.recordset[0] as { mail: string | null } | undefined;
    return row?.mail ?? null;
  }

  async findGuestUserIds(): Promise<string[]> {
    const pool = await this.getPool();
    const result = await pool.request().query("SELECT user_id FROM M_USER WHERE is_guest = 1");

    return (result.recordset as { user_id: string }[]).map((row) => row.user_id);
  }
}
