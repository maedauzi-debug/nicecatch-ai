/**
 * チャネル別の最終成功取得日時を管理するインターフェース。
 * 対応：JOB-01の取得期間仕様（人間判断により確定）。
 *
 * 【設計方針】JOB-01が「初回：直近30×24時間」「2回目以降：前回成功取得日時〜今回実行時刻」
 * という取得期間を決定するために、チャネル単位で最終成功取得日時を保持する。
 * M_TARGET_CHANNEL・T_BATCH_LOGのいずれにもこの粒度の情報を保持する列がないため、
 * 新規テーブルとして管理する（既存資産で代替不可であることを確認済み）。
 *
 * 【失敗時の扱い】JOB-01が途中失敗した場合、最終成功取得日時は更新しない
 * （人間判断により確定）。このRepositoryはあくまで「成功した場合にのみ呼び出される」
 * ことを前提とし、失敗時の巻き戻し処理は持たない（呼び出し側が成功時のみ
 * markFetchSucceededを呼ぶことで担保する）。
 *
 * 【本番実装】AzureSqlChannelFetchStatusRepositoryを提供する（下記）。
 * インメモリ実装（InMemoryChannelFetchStatusRepository）はテスト・ローカル確認用として
 * 引き続き提供する。両者は同じinterfaceを実装する。
 */
import sql from "mssql";

export interface ChannelFetchStatusRepository {
  /**
   * 指定チャネルの最終成功取得日時を返す。記録がなければundefined
   * （＝初回取得として扱う）。
   */
  getLastSuccessFetchedAt(teamId: string, channelId: string): Promise<string | undefined>;

  /**
   * 指定チャネルの最終成功取得日時を更新する。
   * JOB-01が当該チャネルの処理を正常に完了した場合にのみ呼び出すこと。
   */
  markFetchSucceeded(teamId: string, channelId: string, fetchedAt: string): Promise<void>;
}

/**
 * インメモリ実装。テスト・ローカル動作確認専用。本番では使わない。
 */
export class InMemoryChannelFetchStatusRepository implements ChannelFetchStatusRepository {
  private lastSuccessFetchedAt = new Map<string, string>();

  private key(teamId: string, channelId: string): string {
    return `${teamId}:${channelId}`;
  }

  async getLastSuccessFetchedAt(teamId: string, channelId: string): Promise<string | undefined> {
    return this.lastSuccessFetchedAt.get(this.key(teamId, channelId));
  }

  async markFetchSucceeded(teamId: string, channelId: string, fetchedAt: string): Promise<void> {
    this.lastSuccessFetchedAt.set(this.key(teamId, channelId), fetchedAt);
  }

  /** テスト用：内部状態を全消去する */
  clear(): void {
    this.lastSuccessFetchedAt.clear();
  }
}

/**
 * Azure SQL実装（T_CHANNEL_FETCH_STATUS）。
 * 対応：infra/sql/002_channel_fetch_status.sql
 *
 * 【UPSERT】MERGE文を使い、既存レコードがあればUPDATE・なければINSERTする
 * 単一の原子的な操作として実行する。これにより、同一チャネルへの並行呼び出しが
 * 発生しても、SQL Server自体のロックでMERGE文の実行単位は保護される
 * （アプリケーション側で追加の排他制御は行わない。今回のスコープを超える
 * ジョブ制御機構は追加しないという方針に従う）。
 */
export class AzureSqlChannelFetchStatusRepository implements ChannelFetchStatusRepository {
  constructor(private getPool: () => Promise<sql.ConnectionPool>) {}

  async getLastSuccessFetchedAt(teamId: string, channelId: string): Promise<string | undefined> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("teamId", sql.NVarChar(100), teamId)
      .input("channelId", sql.NVarChar(200), channelId)
      .query(
        "SELECT last_success_fetched_at FROM T_CHANNEL_FETCH_STATUS " +
          "WHERE team_id = @teamId AND channel_id = @channelId",
      );

    const row = result.recordset[0] as { last_success_fetched_at: Date } | undefined;
    if (!row) return undefined;
    return row.last_success_fetched_at.toISOString();
  }

  async markFetchSucceeded(teamId: string, channelId: string, fetchedAt: string): Promise<void> {
    const pool = await this.getPool();
    await pool
      .request()
      .input("teamId", sql.NVarChar(100), teamId)
      .input("channelId", sql.NVarChar(200), channelId)
      .input("fetchedAt", sql.DateTime2, new Date(fetchedAt))
      .query(
        "MERGE T_CHANNEL_FETCH_STATUS AS target " +
          "USING (SELECT @teamId AS team_id, @channelId AS channel_id) AS source " +
          "ON target.team_id = source.team_id AND target.channel_id = source.channel_id " +
          "WHEN MATCHED THEN UPDATE SET last_success_fetched_at = @fetchedAt " +
          "WHEN NOT MATCHED THEN INSERT (team_id, channel_id, last_success_fetched_at) " +
          "VALUES (@teamId, @channelId, @fetchedAt);",
      );
  }
}
