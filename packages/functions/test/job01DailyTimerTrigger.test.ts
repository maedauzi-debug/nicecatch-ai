import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

/**
 * job01DailyTimerTrigger.ts（本番Timer Trigger）の統合テスト。
 * job01VerificationHttpTrigger.test.tsと同じ方針・同じモック構成を踏襲する。
 *
 * 【AzureSqlBatchLogRepositoryのモック方針】job00SyncMasterTimerTrigger.test.ts
 * と同じ理由で、SQLクエリレベルではなくRepositoryクラス自体をモックする
 * （findGuestUserIds用のSQLモックプールと混在させると、findLatestJobRunFor
 * BusinessDateの戻り値が意図せずundefinedになりSKIPしてしまうため）。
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
  // アロー関数はnewで呼び出せないため（JS仕様）、function式を使う
  AzureSqlBatchLogRepository: vi.fn().mockImplementation(function () {
    return {
      findLatestJobRunForBusinessDate: (...args: unknown[]) =>
        mockFindLatestJobRunForBusinessDate(...args),
    };
  }),
}));

/**
 * mssqlのConnectionPool.request().query()チェーンを模した最小限のモック。
 * userRepository.findGuestUserIds()がTrigger内で
 * 直接呼ばれるようになったため用意する。
 */
function makeMockSqlPool(recordset: { user_id: string }[] = []) {
  const request = {
    input: vi.fn(function (this: unknown) {
      return this;
    }),
    query: vi.fn(async () => ({ recordset })),
  };
  return { request: vi.fn(() => request) };
}

describe("job01DailyTimer（本番Timer Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env = { ...originalEnv };
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    process.env.AZURE_TENANT_ID_JOB01 = "tenant-test";
    process.env.AZURE_CLIENT_ID_JOB01 = "client-test";
    process.env.AZURE_CLIENT_SECRET_JOB01 = "super-secret-value-should-never-leak";
    mockGetGraphClient.mockReturnValue({});
    mockGetAzureSqlPool.mockResolvedValue(makeMockSqlPool([]));
    // 既定ではJOB-00が本日成功している前提（既存のguestChecker系テストを
    // 壊さないため）。JOB-00依存制御自体のテストでは個別に上書きする。
    mockFindLatestJobRunForBusinessDate.mockResolvedValue("success");
  });

  it("Trigger登録：cronが基本設計書の起動時刻（01:00 JST想定）と一致する", async () => {
    const appTimerSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, timer: appTimerSpy } };
    });

    await import("../src/functions/job01DailyTimerTrigger.js");

    expect(appTimerSpy).toHaveBeenCalledWith(
      "job01DailyTimer",
      expect.objectContaining({ schedule: "0 0 1 * * *" }),
    );
  });

  it("Graph認証に必要な環境変数が不足している場合、明確なエラーになる", async () => {
    delete process.env.AZURE_CLIENT_SECRET_JOB01;

    const { job01DailyTimer } = await import("../src/functions/job01DailyTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job01DailyTimer({} as never, mockContext as never)).rejects.toThrow(
      "AZURE_CLIENT_SECRET_JOB01",
    );
  });

  it("正常系：JOB-00がsuccessの場合、runJob01の結果がログ出力される", async () => {
    mockRunJob01.mockResolvedValue({ channelsProcessed: 2, perChannelResults: [] });

    const { job01DailyTimer } = await import("../src/functions/job01DailyTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job01DailyTimer({} as never, mockContext as never);

    expect(mockRunJob01).toHaveBeenCalledTimes(1);
    expect(mockContext.log).toHaveBeenCalledWith(expect.stringContaining("channelsProcessed=2"));
    // runJob01へ暫定の固定Connection IDが渡される
    expect(mockRunJob01).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: DEFAULT_CONNECTION_ID }),
    );
  });

  it("重要：M_USERのゲストユーザーがguestCheckerへ正しく反映される", async () => {
    mockGetAzureSqlPool.mockResolvedValue(makeMockSqlPool([{ user_id: "guest-001" }]));
    mockRunJob01.mockResolvedValue({ channelsProcessed: 0, perChannelResults: [] });

    const { job01DailyTimer } = await import("../src/functions/job01DailyTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job01DailyTimer({} as never, mockContext as never);

    const callArgs = mockRunJob01.mock.calls[0]?.[0] as {
      guestChecker: { isGuest(id: string): boolean };
    };
    expect(callArgs.guestChecker.isGuest("guest-001")).toBe(true);
    expect(callArgs.guestChecker.isGuest("member-001")).toBe(false);
  });

  it("M_USERにゲストが存在しない場合、guestCheckerは誰もゲストと判定しない", async () => {
    mockGetAzureSqlPool.mockResolvedValue(makeMockSqlPool([]));
    mockRunJob01.mockResolvedValue({ channelsProcessed: 0, perChannelResults: [] });

    const { job01DailyTimer } = await import("../src/functions/job01DailyTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job01DailyTimer({} as never, mockContext as never);

    const callArgs = mockRunJob01.mock.calls[0]?.[0] as {
      guestChecker: { isGuest(id: string): boolean };
    };
    expect(callArgs.guestChecker.isGuest("anyone")).toBe(false);
  });

  it("JOB-00依存制御：JOB-00がsuccessの場合、runJob01が実行される", async () => {
    mockFindLatestJobRunForBusinessDate.mockResolvedValue("success");
    mockRunJob01.mockResolvedValue({ channelsProcessed: 1, perChannelResults: [] });

    const { job01DailyTimer } = await import("../src/functions/job01DailyTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job01DailyTimer({} as never, mockContext as never);

    expect(mockRunJob01).toHaveBeenCalledTimes(1);
  });

  it("JOB-00依存制御：最新状態の確認に、暫定の固定Connection IDを渡す", async () => {
    mockFindLatestJobRunForBusinessDate.mockResolvedValue("success");
    mockRunJob01.mockResolvedValue({ channelsProcessed: 1, perChannelResults: [] });

    const { job01DailyTimer } = await import("../src/functions/job01DailyTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job01DailyTimer({} as never, mockContext as never);

    expect(mockFindLatestJobRunForBusinessDate).toHaveBeenCalledWith(
      "JOB-00",
      expect.any(String),
      expect.any(String),
      DEFAULT_CONNECTION_ID,
    );
  });

  it("JOB-00依存制御：JOB-00がrunningの場合、SKIPしrunJob01は呼ばれない", async () => {
    mockFindLatestJobRunForBusinessDate.mockResolvedValue("running");

    const { job01DailyTimer } = await import("../src/functions/job01DailyTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job01DailyTimer({} as never, mockContext as never);

    expect(mockRunJob01).not.toHaveBeenCalled();
    expect(mockContext.log).toHaveBeenCalledWith(expect.stringContaining("[DIAG][JOB-01][SKIP]"));
  });

  it("JOB-00依存制御：JOB-00がfailedの場合、SKIPしrunJob01は呼ばれない", async () => {
    mockFindLatestJobRunForBusinessDate.mockResolvedValue("failed");

    const { job01DailyTimer } = await import("../src/functions/job01DailyTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job01DailyTimer({} as never, mockContext as never);

    expect(mockRunJob01).not.toHaveBeenCalled();
  });

  it("JOB-00依存制御：JOB-00がpartialの場合、SKIPしrunJob01は呼ばれない", async () => {
    mockFindLatestJobRunForBusinessDate.mockResolvedValue("partial");

    const { job01DailyTimer } = await import("../src/functions/job01DailyTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job01DailyTimer({} as never, mockContext as never);

    expect(mockRunJob01).not.toHaveBeenCalled();
  });

  it("JOB-00依存制御：JOB-00の記録がない場合（undefined）、SKIPしrunJob01は呼ばれない", async () => {
    mockFindLatestJobRunForBusinessDate.mockResolvedValue(undefined);

    const { job01DailyTimer } = await import("../src/functions/job01DailyTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job01DailyTimer({} as never, mockContext as never);

    expect(mockRunJob01).not.toHaveBeenCalled();
    expect(mockContext.log).toHaveBeenCalledWith(expect.stringContaining("no record"));
  });
});
