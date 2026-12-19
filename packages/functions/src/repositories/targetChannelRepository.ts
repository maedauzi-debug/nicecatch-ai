/**
 * 対象チャネルマスタ（M_TARGET_CHANNEL）の永続化インターフェース。
 * 対応：基本設計書 6.2節（M_TARGET_CHANNEL）、要件定義書 FR-109・FR-201
 *
 * JOB-01が、対象チーム・チャネルの一覧を取得するために使う。
 * orgRelationRepository.ts・userRepository.tsと同様、汎用的なCRUDメソッドは持たず、
 * ユースケースに直結した最小限のメソッドのみを持つ。
 *
 * 【本番実装】AzureSqlTargetChannelRepositoryを提供する（下記）。
 * インメモリ実装（InMemoryTargetChannelRepository）はテスト・ローカル確認用として
 * 引き続き提供する。両者は同じinterfaceを実装する。
 */
import sql from "mssql";

/** M_TARGET_CHANNELの1レコード */
export interface TargetChannel {
  teamId: string;
  channelId: string;
  teamDisplayName: string;
  channelDisplayName: string;
  isActive: boolean;
}

export interface TargetChannelRepository {
  /**
   * is_active=trueの対象チャネル一覧を返す（JOB-01が巡回する対象）。
   * 指定したconnectionIdに属するチャネルのみを返す（複数Connectionの
   * チャネルが混在しても、他Connectionのチャネルを巡回しないため）。
   */
  findActiveChannels(connectionId: string): Promise<TargetChannel[]>;
}

/**
 * インメモリ実装。テスト・ローカル動作確認専用。本番では使わない。
 */
export class InMemoryTargetChannelRepository implements TargetChannelRepository {
  constructor(private channels: TargetChannel[] = []) {}

  // connectionIdはインターフェースへの追従のみ（InMemory実装のTargetChannelは
  // connectionIdを持たないため、絞り込みは行わない）。
  async findActiveChannels(_connectionId: string): Promise<TargetChannel[]> {
    return this.channels.filter((c) => c.isActive);
  }

  /** テスト用：対象チャネルを追加する */
  add(channel: TargetChannel): void {
    this.channels.push(channel);
  }

  /** テスト用：内部状態を全消去する */
  clear(): void {
    this.channels = [];
  }
}

/**
 * Azure SQL実装（M_TARGET_CHANNEL）。
 * 対応：infra/sql/001_init_schema.sqlのM_TARGET_CHANNELテーブル定義。
 * AzureSqlChannelFetchStatusRepository・AzureSqlUserRepository（既存実装）と
 * 同じ設計パターンを踏襲する。
 */
export class AzureSqlTargetChannelRepository implements TargetChannelRepository {
  constructor(private getPool: () => Promise<sql.ConnectionPool>) {}

  async findActiveChannels(connectionId: string): Promise<TargetChannel[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("connectionId", sql.NVarChar(50), connectionId)
      .query(
        "SELECT team_id, channel_id, team_display_name, channel_display_name, is_active " +
          "FROM M_TARGET_CHANNEL WHERE is_active = 1 AND connection_id = @connectionId",
      );

    return (
      result.recordset as {
        team_id: string;
        channel_id: string;
        team_display_name: string;
        channel_display_name: string;
        is_active: boolean;
      }[]
    ).map((row) => ({
      teamId: row.team_id,
      channelId: row.channel_id,
      teamDisplayName: row.team_display_name,
      channelDisplayName: row.channel_display_name,
      isActive: row.is_active,
    }));
  }
}
