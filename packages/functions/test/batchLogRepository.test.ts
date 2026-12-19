import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  InMemoryBatchLogRepository,
  AzureSqlBatchLogRepository,
} from "../src/repositories/batchLogRepository";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;

describe("InMemoryBatchLogRepository（JOB-00→JOB-01依存制御）", () => {
  let repo: InMemoryBatchLogRepository;
  beforeEach(() => {
    repo = new InMemoryBatchLogRepository();
  });

  it("RUNNING INSERT：startJobRunはユニークなlog_idを返す", async () => {
    const logId1 = await repo.startJobRun("JOB-00", "2026-09-15T15:50:00.000Z", CONN);
    const logId2 = await repo.startJobRun("JOB-00", "2026-09-15T15:51:00.000Z", CONN);
    expect(logId1).not.toBe(logId2);
  });

  it("SUCCESS UPDATE：finishJobRunSuccessで最新状態がsuccessになる", async () => {
    const logId = await repo.startJobRun("JOB-00", "2026-09-15T15:50:00.000Z", CONN);
    await repo.finishJobRunSuccess(logId, "2026-09-15T15:50:30.000Z");

    const status = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );
    expect(status).toBe("success");
  });

  it("FAILED UPDATE：finishJobRunFailedで最新状態がfailedになり、error_messageが保存される", async () => {
    const logId = await repo.startJobRun("JOB-00", "2026-09-15T15:50:00.000Z", CONN);
    await repo.finishJobRunFailed(logId, "2026-09-15T15:50:10.000Z", "Graph API error");

    const status = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );
    expect(status).toBe("failed");
  });

  it("log_id指定更新：存在しないlog_idへのSUCCESS更新はエラーになる", async () => {
    await expect(repo.finishJobRunSuccess(999, "2026-09-15T15:50:30.000Z")).rejects.toThrow();
  });

  it("log_id指定更新：存在しないlog_idへのFAILED更新はエラーになる", async () => {
    await expect(
      repo.finishJobRunFailed(999, "2026-09-15T15:50:30.000Z", "error"),
    ).rejects.toThrow();
  });

  it("最新レコード取得：レコードがなければundefinedを返す", async () => {
    const status = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );
    expect(status).toBeUndefined();
  });

  it("log_id DESC：複数レコードがある場合、最新（最後にstartJobRunしたもの）を返す", async () => {
    const logId1 = await repo.startJobRun("JOB-00", "2026-09-15T15:50:00.000Z", CONN);
    await repo.finishJobRunSuccess(logId1, "2026-09-15T15:50:30.000Z");

    const logId2 = await repo.startJobRun("JOB-00", "2026-09-15T15:55:00.000Z", CONN);
    await repo.finishJobRunFailed(logId2, "2026-09-15T15:55:10.000Z", "再実行失敗");

    const status = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );
    // 最新（2回目）はfailedのため、1回目のsuccessではなくfailedが返るべき
    expect(status).toBe("failed");
  });

  it("複数レコード：FAILED→SUCCESSの順なら最新のsuccessが返る", async () => {
    const logId1 = await repo.startJobRun("JOB-00", "2026-09-15T15:50:00.000Z", CONN);
    await repo.finishJobRunFailed(logId1, "2026-09-15T15:50:10.000Z", "1回目失敗");

    const logId2 = await repo.startJobRun("JOB-00", "2026-09-15T15:55:00.000Z", CONN);
    await repo.finishJobRunSuccess(logId2, "2026-09-15T15:55:30.000Z");

    const status = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );
    expect(status).toBe("success");
  });

  it("前日除外：範囲外（前日）のレコードは対象にならない", async () => {
    const logId = await repo.startJobRun("JOB-00", "2026-09-14T15:50:00.000Z", CONN); // JST9/15の前日分
    await repo.finishJobRunSuccess(logId, "2026-09-14T15:50:30.000Z");

    // JST9/16の範囲で検索（9/15分のrunは含まれないはず）
    const status = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );
    expect(status).toBeUndefined();
  });

  it("running中は最新状態としてrunningが返る（partialはSUCCESS扱いされない、と同じ考え方）", async () => {
    await repo.startJobRun("JOB-00", "2026-09-15T15:50:00.000Z", CONN);

    const status = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );
    expect(status).toBe("running");
    expect(status).not.toBe("success");
  });

  it("connection_id分離：別のconnectionIdのレコードは最新状態の対象にならない", async () => {
    const otherLogId = await repo.startJobRun("JOB-00", "2026-09-15T15:50:00.000Z", "conn-aaaaa");
    await repo.finishJobRunSuccess(otherLogId, "2026-09-15T15:50:30.000Z");

    const statusForDefault = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );
    const statusForOther = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      "conn-aaaaa",
    );

    expect(statusForDefault).toBeUndefined();
    expect(statusForOther).toBe("success");
  });
});

/**
 * mssqlのConnectionPool.request().query()チェーンを模した最小限のモック。
 * userRepository.test.tsと同じパターンを踏襲する。
 */
function makeMockPool(queryResults: unknown[]) {
  let callIndex = 0;
  const request = {
    input: vi.fn(function (this: unknown) {
      return this;
    }),
    query: vi.fn(async () => {
      const result = queryResults[callIndex];
      callIndex += 1;
      return result;
    }),
  };
  return { request: vi.fn(() => request), requestObject: request };
}

describe("AzureSqlBatchLogRepository（実DB接続なし・SQL呼び出しロジックの検証のみ）", () => {
  it("startJobRun：OUTPUT INSERTED.log_idの結果からlog_idを取得する", async () => {
    const pool = makeMockPool([{ recordset: [{ log_id: 42 }] }]);
    const repo = new AzureSqlBatchLogRepository(async () => pool as never);

    const logId = await repo.startJobRun("JOB-00", "2026-09-15T15:50:00.000Z", CONN);

    expect(logId).toBe(42);
  });

  it("startJobRun：INSERT文がconnection_id列を含み、connectionIdをパラメータとして渡す", async () => {
    const pool = makeMockPool([{ recordset: [{ log_id: 1 }] }]);
    const repo = new AzureSqlBatchLogRepository(async () => pool as never);

    await repo.startJobRun("JOB-00", "2026-09-15T15:50:00.000Z", CONN);

    const queryText = String((pool.requestObject.query.mock.calls as unknown[][])[0]?.[0]);
    expect(queryText).toContain(
      "INSERT INTO T_BATCH_LOG (job_name, connection_id, started_at, status)",
    );
    expect(queryText).toContain("VALUES (@jobName, @connectionId, @startedAt, 'running')");
    expect(pool.requestObject.input).toHaveBeenCalledWith("connectionId", expect.anything(), CONN);
  });

  it("startJobRun：log_idが取得できない場合はエラーになる", async () => {
    const pool = makeMockPool([{ recordset: [] }]);
    const repo = new AzureSqlBatchLogRepository(async () => pool as never);

    await expect(repo.startJobRun("JOB-00", "2026-09-15T15:50:00.000Z", CONN)).rejects.toThrow();
  });

  it("finishJobRunSuccess：rowsAffectedが0の場合はエラーになる（存在しないlog_id）", async () => {
    const pool = makeMockPool([{ rowsAffected: [0] }]);
    const repo = new AzureSqlBatchLogRepository(async () => pool as never);

    await expect(repo.finishJobRunSuccess(999, "2026-09-15T15:50:30.000Z")).rejects.toThrow();
  });

  it("finishJobRunSuccess：rowsAffectedが1の場合は正常終了する", async () => {
    const pool = makeMockPool([{ rowsAffected: [1] }]);
    const repo = new AzureSqlBatchLogRepository(async () => pool as never);

    await expect(repo.finishJobRunSuccess(1, "2026-09-15T15:50:30.000Z")).resolves.toBeUndefined();
  });

  it("finishJobRunFailed：rowsAffectedが0の場合はエラーになる（存在しないlog_id）", async () => {
    const pool = makeMockPool([{ rowsAffected: [0] }]);
    const repo = new AzureSqlBatchLogRepository(async () => pool as never);

    await expect(
      repo.finishJobRunFailed(999, "2026-09-15T15:50:30.000Z", "error"),
    ).rejects.toThrow();
  });

  it("findLatestJobRunForBusinessDate：TOP 1 ... ORDER BY log_id DESCで取得したstatusを返す", async () => {
    const pool = makeMockPool([{ recordset: [{ status: "success" }] }]);
    const repo = new AzureSqlBatchLogRepository(async () => pool as never);

    const status = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );

    expect(status).toBe("success");
  });

  it("findLatestJobRunForBusinessDate：WHERE句がconnection_idで絞り込み、パラメータを渡す", async () => {
    const pool = makeMockPool([{ recordset: [{ status: "success" }] }]);
    const repo = new AzureSqlBatchLogRepository(async () => pool as never);

    await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );

    const queryText = String((pool.requestObject.query.mock.calls as unknown[][])[0]?.[0]);
    expect(queryText).toContain("connection_id = @connectionId");
    expect(pool.requestObject.input).toHaveBeenCalledWith("connectionId", expect.anything(), CONN);
  });

  it("findLatestJobRunForBusinessDate：該当なしの場合、undefinedを返す", async () => {
    const pool = makeMockPool([{ recordset: [] }]);
    const repo = new AzureSqlBatchLogRepository(async () => pool as never);

    const status = await repo.findLatestJobRunForBusinessDate(
      "JOB-00",
      "2026-09-15T15:00:00.000Z",
      "2026-09-16T15:00:00.000Z",
      CONN,
    );

    expect(status).toBeUndefined();
  });
});
