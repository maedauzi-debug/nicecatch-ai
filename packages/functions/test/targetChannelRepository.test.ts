import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  InMemoryTargetChannelRepository,
  AzureSqlTargetChannelRepository,
  type TargetChannel,
} from "../src/repositories/targetChannelRepository";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;

function channel(overrides: Partial<TargetChannel> = {}): TargetChannel {
  return {
    teamId: "team-1",
    channelId: "chan-1",
    teamDisplayName: "開発チーム",
    channelDisplayName: "general",
    isActive: true,
    ...overrides,
  };
}

describe("findActiveChannels（JOB-01向け：is_active=trueの対象チャネル取得）", () => {
  let repo: InMemoryTargetChannelRepository;
  beforeEach(() => {
    repo = new InMemoryTargetChannelRepository();
  });

  it("is_active=trueのチャネルのみが返る", async () => {
    repo.add(channel({ channelId: "chan-1", isActive: true }));
    const result = await repo.findActiveChannels(CONN);
    expect(result.map((c) => c.channelId)).toEqual(["chan-1"]);
  });

  it("is_active=falseのチャネルは返らない", async () => {
    repo.add(channel({ channelId: "chan-1", isActive: false }));
    const result = await repo.findActiveChannels(CONN);
    expect(result).toEqual([]);
  });

  it("複数チャネルが存在する場合、有効なものだけが返る", async () => {
    repo.add(channel({ channelId: "chan-1", isActive: true }));
    repo.add(channel({ channelId: "chan-2", isActive: false }));
    repo.add(channel({ channelId: "chan-3", isActive: true }));
    const result = await repo.findActiveChannels(CONN);
    expect(result.map((c) => c.channelId).sort()).toEqual(["chan-1", "chan-3"]);
  });

  it("対象チャネルが存在しない場合、空配列が返る", async () => {
    const result = await repo.findActiveChannels(CONN);
    expect(result).toEqual([]);
  });
});

describe("AzureSqlTargetChannelRepository（実DB接続なし・SQL呼び出しロジックの検証のみ）", () => {
  /**
   * mssqlのConnectionPool.request()が返すチェーンを模した最小限のモック。
   * 実際のAzure SQLへは接続しない（既存のAzureSqlUserRepository.test.tsと同じパターン）。
   */
  function makeMockPool(queryResult: { recordset: unknown[] }) {
    const inputCalls: { name: string; value: unknown }[] = [];
    const request = {
      input: vi.fn((name: string, _type: unknown, value: unknown) => {
        inputCalls.push({ name, value });
        return request;
      }),
      query: vi.fn(async () => queryResult),
    };
    const pool = { request: vi.fn(() => request) };
    return { pool, request, inputCalls };
  }

  it("is_active = 1の条件でSELECTし、結果をTargetChannel型へ正しく変換する", async () => {
    const { pool, request } = makeMockPool({
      recordset: [
        {
          team_id: "team-1",
          channel_id: "chan-1",
          team_display_name: "チームA",
          channel_display_name: "channel-a",
          is_active: true,
        },
      ],
    });
    const repo = new AzureSqlTargetChannelRepository(async () => pool as never);

    const result = await repo.findActiveChannels(CONN);

    expect(request.query).toHaveBeenCalledWith(expect.stringContaining("is_active = 1"));
    expect(request.query).toHaveBeenCalledWith(expect.stringContaining("M_TARGET_CHANNEL"));
    expect(result).toEqual([
      {
        teamId: "team-1",
        channelId: "chan-1",
        teamDisplayName: "チームA",
        channelDisplayName: "channel-a",
        isActive: true,
      },
    ]);
  });

  it("SQL文がconnection_idで絞り込み、connectionIdパラメータが渡る", async () => {
    const { pool, request, inputCalls } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlTargetChannelRepository(async () => pool as never);

    await repo.findActiveChannels("conn-c");

    expect(request.query).toHaveBeenCalledWith(
      expect.stringContaining("WHERE is_active = 1 AND connection_id = @connectionId"),
    );
    expect(inputCalls).toEqual([{ name: "connectionId", value: "conn-c" }]);
  });

  it("該当なしの場合、空配列を返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlTargetChannelRepository(async () => pool as never);

    const result = await repo.findActiveChannels(CONN);

    expect(result).toEqual([]);
  });

  it("複数件の場合、全件が正しく変換される", async () => {
    const { pool } = makeMockPool({
      recordset: [
        {
          team_id: "team-1",
          channel_id: "chan-1",
          team_display_name: "チームA",
          channel_display_name: "channel-a",
          is_active: true,
        },
        {
          team_id: "team-2",
          channel_id: "chan-2",
          team_display_name: "チームB",
          channel_display_name: "channel-b",
          is_active: true,
        },
      ],
    });
    const repo = new AzureSqlTargetChannelRepository(async () => pool as never);

    const result = await repo.findActiveChannels(CONN);

    expect(result).toHaveLength(2);
    expect(result[1]).toEqual({
      teamId: "team-2",
      channelId: "chan-2",
      teamDisplayName: "チームB",
      channelDisplayName: "channel-b",
      isActive: true,
    });
  });
});
