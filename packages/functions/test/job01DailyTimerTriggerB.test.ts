import { describe, it, expect, vi, beforeEach } from "vitest";
import { CONNECTION_ID_B, DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

/**
 * job01DailyTimerTriggerB.ts（Bテナント用Timer Trigger）のテスト。
 * job01DailyTimerTrigger.test.tsと同じモック方針。実際のAzure SQL・Graph APIには接続しない。
 */

const mockGetAzureSqlPool = vi.fn();
vi.mock("../src/lib/azureSqlConnection", () => ({
  getAzureSqlPool: (...args: unknown[]) => mockGetAzureSqlPool(...args),
}));

const mockGetGraphClient = vi.fn();
const mockRunJob01 = vi.fn();
vi.mock("@nicecatch/shared", async () => {
  const actual = await vi.importActual("@nicecatch/shared");
  return {
    ...actual,
    getGraphClient: (...args: unknown[]) => mockGetGraphClient(...args),
  };
});
vi.mock("../src/jobs/job01FetchMessages", () => ({
  runJob01: (...args: unknown[]) => mockRunJob01(...args),
}));

const mockFindLatestJobRunForBusinessDate = vi.fn();
vi.mock("../src/repositories/batchLogRepository", () => ({
  AzureSqlBatchLogRepository: vi.fn().mockImplementation(function () {
    return {
      findLatestJobRunForBusinessDate: (...args: unknown[]) =>
        mockFindLatestJobRunForBusinessDate(...args),
    };
  }),
}));

function makeMockSqlPool(recordset: { user_id: string }[] = []) {
  const request = {
    input: vi.fn(function (this: unknown) {
      return this;
    }),
    query: vi.fn(async () => ({ recordset })),
  };
  return { request: vi.fn(() => request) };
}

describe("job01DailyTimerB（Bテナント用Timer Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env = { ...originalEnv };
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    process.env.AZURE_TENANT_ID_JOB01B = "tenant-test";
    process.env.AZURE_CLIENT_ID_JOB01B = "client-test";
    process.env.AZURE_CLIENT_SECRET_JOB01B = "super-secret-value-should-never-leak";
    mockGetGraphClient.mockReturnValue({});
    mockGetAzureSqlPool.mockResolvedValue(makeMockSqlPool([]));
    mockFindLatestJobRunForBusinessDate.mockResolvedValue("success");
  });

  it("Trigger登録：既存と別のFunction名で、cronは既存と同じ", async () => {
    const appTimerSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, timer: appTimerSpy } };
    });

    await import("../src/functions/job01DailyTimerTriggerB.js");

    expect(appTimerSpy).toHaveBeenCalledWith(
      "job01DailyTimerB",
      expect.objectContaining({ schedule: "0 0 1 * * *" }),
    );
  });

  it("Graph認証に必要な環境変数が不足している場合、明確なエラーになる", async () => {
    delete process.env.AZURE_CLIENT_SECRET_JOB01B;

    const { job01DailyTimerB } = await import("../src/functions/job01DailyTimerTriggerB.js");
    const mockContext = { log: vi.fn() };

    await expect(job01DailyTimerB({} as never, mockContext as never)).rejects.toThrow(
      "AZURE_CLIENT_SECRET_JOB01B",
    );
  });

  it("A用の環境変数（Bサフィックスなし）だけが設定されていても、B用は認証情報を読まず実行されない", async () => {
    delete process.env.AZURE_TENANT_ID_JOB01B;
    delete process.env.AZURE_CLIENT_ID_JOB01B;
    delete process.env.AZURE_CLIENT_SECRET_JOB01B;
    process.env.AZURE_TENANT_ID_JOB01 = "tenant-a";
    process.env.AZURE_CLIENT_ID_JOB01 = "client-a";
    process.env.AZURE_CLIENT_SECRET_JOB01 = "secret-a-should-never-be-used";

    const { job01DailyTimerB } = await import("../src/functions/job01DailyTimerTriggerB.js");

    await expect(job01DailyTimerB({} as never, { log: vi.fn() } as never)).rejects.toThrow(
      "AZURE_TENANT_ID_JOB01B",
    );
    expect(mockGetGraphClient).not.toHaveBeenCalled();
    expect(mockRunJob01).not.toHaveBeenCalled();
  });

  it("JOB-00の成功確認とrunJob01の両方に、CONNECTION_ID_Bを渡す", async () => {
    mockRunJob01.mockResolvedValue({ channelsProcessed: 1, perChannelResults: [] });

    const { job01DailyTimerB } = await import("../src/functions/job01DailyTimerTriggerB.js");
    const mockContext = { log: vi.fn() };

    await job01DailyTimerB({} as never, mockContext as never);

    expect(mockFindLatestJobRunForBusinessDate).toHaveBeenCalledWith(
      "JOB-00",
      expect.any(String),
      expect.any(String),
      CONNECTION_ID_B,
    );
    expect(mockRunJob01).toHaveBeenCalledTimes(1);
    expect(mockRunJob01).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: CONNECTION_ID_B }),
    );
    expect(CONNECTION_ID_B).not.toBe(DEFAULT_CONNECTION_ID);
    expect(mockGetGraphClient).toHaveBeenCalledWith({
      tenantId: "tenant-test",
      clientId: "client-test",
      clientSecret: "super-secret-value-should-never-leak",
    });
    expect(mockContext.log).toHaveBeenCalledWith(expect.stringContaining("channelsProcessed=1"));
  });

  it("ゲストユーザーがguestCheckerへ反映される", async () => {
    mockGetAzureSqlPool.mockResolvedValue(makeMockSqlPool([{ user_id: "guest-001" }]));
    mockRunJob01.mockResolvedValue({ channelsProcessed: 0, perChannelResults: [] });

    const { job01DailyTimerB } = await import("../src/functions/job01DailyTimerTriggerB.js");
    await job01DailyTimerB({} as never, { log: vi.fn() } as never);

    const callArgs = mockRunJob01.mock.calls[0]?.[0] as {
      guestChecker: { isGuest(id: string): boolean };
    };
    expect(callArgs.guestChecker.isGuest("guest-001")).toBe(true);
    expect(callArgs.guestChecker.isGuest("member-001")).toBe(false);
  });

  it.each(["running", "failed", "partial", undefined])(
    "JOB-00依存制御：最新状態が%sの場合、SKIPしrunJob01は呼ばれない",
    async (status) => {
      mockFindLatestJobRunForBusinessDate.mockResolvedValue(status);

      const { job01DailyTimerB } = await import("../src/functions/job01DailyTimerTriggerB.js");
      const mockContext = { log: vi.fn() };

      await job01DailyTimerB({} as never, mockContext as never);

      expect(mockRunJob01).not.toHaveBeenCalled();
      expect(mockContext.log).toHaveBeenCalledWith(
        expect.stringContaining("[DIAG][JOB-01B][SKIP]"),
      );
    },
  );

  it("runJob01が失敗した場合、例外をrethrowする", async () => {
    mockRunJob01.mockRejectedValue(new Error("取得失敗（テスト用）"));

    const { job01DailyTimerB } = await import("../src/functions/job01DailyTimerTriggerB.js");

    await expect(job01DailyTimerB({} as never, { log: vi.fn() } as never)).rejects.toThrow(
      "取得失敗（テスト用）",
    );
  });
});
