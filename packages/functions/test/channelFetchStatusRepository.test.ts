import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  InMemoryChannelFetchStatusRepository,
  AzureSqlChannelFetchStatusRepository,
} from "../src/repositories/channelFetchStatusRepository";

describe("getLastSuccessFetchedAt / markFetchSucceeded", () => {
  let repo: InMemoryChannelFetchStatusRepository;
  beforeEach(() => {
    repo = new InMemoryChannelFetchStatusRepository();
  });

  it("記録がない場合はundefinedを返す（初回取得として扱う）", async () => {
    const result = await repo.getLastSuccessFetchedAt("team-1", "chan-1");
    expect(result).toBeUndefined();
  });

  it("markFetchSucceeded後は、その日時が返る", async () => {
    await repo.markFetchSucceeded("team-1", "chan-1", "2026-08-20T01:00:00Z");
    const result = await repo.getLastSuccessFetchedAt("team-1", "chan-1");
    expect(result).toBe("2026-08-20T01:00:00Z");
  });

  it("同じチャネルに再度markFetchSucceededすると、最新の値で更新される", async () => {
    await repo.markFetchSucceeded("team-1", "chan-1", "2026-08-20T01:00:00Z");
    await repo.markFetchSucceeded("team-1", "chan-1", "2026-08-21T01:00:00Z");
    const result = await repo.getLastSuccessFetchedAt("team-1", "chan-1");
    expect(result).toBe("2026-08-21T01:00:00Z");
  });

  it("チャネルごとに独立して管理される", async () => {
    await repo.markFetchSucceeded("team-1", "chan-1", "2026-08-20T01:00:00Z");
    const other = await repo.getLastSuccessFetchedAt("team-1", "chan-2");
    expect(other).toBeUndefined();
  });

  it("同一teamId配下でも異なるchannelIdは別レコードとして扱う", async () => {
    await repo.markFetchSucceeded("team-1", "chan-1", "2026-08-20T01:00:00Z");
    await repo.markFetchSucceeded("team-1", "chan-2", "2026-08-20T02:00:00Z");
    expect(await repo.getLastSuccessFetchedAt("team-1", "chan-1")).toBe("2026-08-20T01:00:00Z");
    expect(await repo.getLastSuccessFetchedAt("team-1", "chan-2")).toBe("2026-08-20T02:00:00Z");
  });
});

describe("AzureSqlChannelFetchStatusRepository（実DB接続なし・SQL呼び出しロジックの検証のみ）", () => {
  /**
   * mssqlのConnectionPool.request()が返すチェーン（.input().input().query()）を模した
   * 最小限のモック。実際のAzure SQLへは接続しない。呼び出されたSQL文・パラメータを
   * 記録し、アサーションで検証する。
   */
  function makeMockPool(queryResult: { recordset: unknown[] }) {
    const inputCalls: { name: string; value: unknown }[] = [];
    let queryText = "";
    const request = {
      input: vi.fn((name: string, _type: unknown, value: unknown) => {
        inputCalls.push({ name, value });
        return request;
      }),
      query: vi.fn(async (text: string) => {
        queryText = text;
        return queryResult;
      }),
    };
    const pool = { request: vi.fn(() => request) };
    return { pool, inputCalls, getQueryText: () => queryText };
  }

  it("getLastSuccessFetchedAt：レコードがあればISO文字列に変換して返す", async () => {
    const { pool, inputCalls } = makeMockPool({
      recordset: [{ last_success_fetched_at: new Date("2026-08-20T01:00:00.000Z") }],
    });
    const repo = new AzureSqlChannelFetchStatusRepository(async () => pool as never);

    const result = await repo.getLastSuccessFetchedAt("team-1", "chan-1");

    expect(result).toBe("2026-08-20T01:00:00.000Z");
    expect(inputCalls).toEqual(
      expect.arrayContaining([
        { name: "teamId", value: "team-1" },
        { name: "channelId", value: "chan-1" },
      ]),
    );
  });

  it("getLastSuccessFetchedAt：レコードがなければundefinedを返す", async () => {
    const { pool } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlChannelFetchStatusRepository(async () => pool as never);

    const result = await repo.getLastSuccessFetchedAt("team-1", "chan-1");

    expect(result).toBeUndefined();
  });

  it("markFetchSucceeded：MERGE文でUPSERT相当の呼び出しを行う", async () => {
    const { pool, inputCalls, getQueryText } = makeMockPool({ recordset: [] });
    const repo = new AzureSqlChannelFetchStatusRepository(async () => pool as never);

    await repo.markFetchSucceeded("team-1", "chan-1", "2026-08-20T01:00:00.000Z");

    expect(getQueryText()).toContain("MERGE T_CHANNEL_FETCH_STATUS");
    expect(getQueryText()).toContain("WHEN MATCHED THEN UPDATE");
    expect(getQueryText()).toContain("WHEN NOT MATCHED THEN INSERT");
    expect(inputCalls).toEqual(
      expect.arrayContaining([
        { name: "teamId", value: "team-1" },
        { name: "channelId", value: "chan-1" },
      ]),
    );
  });
});
