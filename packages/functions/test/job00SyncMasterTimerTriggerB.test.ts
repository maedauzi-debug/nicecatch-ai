import { describe, it, expect, vi, beforeEach } from "vitest";
import { CONNECTION_ID_B, DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

/**
 * job00SyncMasterTimerTriggerB.ts（Bテナント用Timer Trigger）のテスト。
 * job00SyncMasterTimerTrigger.test.tsと同じモック方針。実際のAzure SQL・Graph APIには
 * 接続せず、配線（環境変数名・Connection ID・Trigger登録・呼び出し順序）のみを検証する。
 */

const mockGetAzureSqlPool = vi.fn();
vi.mock("../src/lib/azureSqlConnection", () => ({
  getAzureSqlPool: (...args: unknown[]) => mockGetAzureSqlPool(...args),
}));

const mockGetGraphClient = vi.fn();
const mockRunJob00 = vi.fn();
vi.mock("@nicecatch/shared", async () => {
  const actual = await vi.importActual("@nicecatch/shared");
  return {
    ...actual,
    getGraphClient: (...args: unknown[]) => mockGetGraphClient(...args),
  };
});
vi.mock("../src/jobs/job00SyncMaster", () => ({
  runJob00: (...args: unknown[]) => mockRunJob00(...args),
}));

const mockStartJobRun = vi.fn();
const mockFinishJobRunSuccess = vi.fn();
const mockFinishJobRunFailed = vi.fn();
vi.mock("../src/repositories/batchLogRepository", () => ({
  AzureSqlBatchLogRepository: vi.fn().mockImplementation(function () {
    return {
      startJobRun: (...args: unknown[]) => mockStartJobRun(...args),
      finishJobRunSuccess: (...args: unknown[]) => mockFinishJobRunSuccess(...args),
      finishJobRunFailed: (...args: unknown[]) => mockFinishJobRunFailed(...args),
    };
  }),
}));

describe("job00SyncMasterTimerB（Bテナント用Timer Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env = { ...originalEnv };
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    process.env.AZURE_TENANT_ID_JOB00B = "tenant-b";
    process.env.AZURE_CLIENT_ID_JOB00B = "client-b";
    process.env.AZURE_CLIENT_SECRET_JOB00B = "super-secret-value-should-never-leak";
    // Aテナント用の環境変数は設定しない（B用Triggerがこれを読まないことの確認のため）
    delete process.env.AZURE_TENANT_ID;
    delete process.env.AZURE_CLIENT_ID;
    delete process.env.AZURE_CLIENT_SECRET;
    mockGetGraphClient.mockReturnValue({});
    mockStartJobRun.mockResolvedValue(1);
    mockFinishJobRunSuccess.mockResolvedValue(undefined);
    mockFinishJobRunFailed.mockResolvedValue(undefined);
  });

  it("Trigger登録：既存と別のFunction名で、cronは既存と同じ", async () => {
    const appTimerSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, timer: appTimerSpy } };
    });

    await import("../src/functions/job00SyncMasterTimerTriggerB.js");

    expect(appTimerSpy).toHaveBeenCalledWith(
      "job00SyncMasterTimerB",
      expect.objectContaining({ schedule: "0 50 0 * * *" }),
    );
  });

  it("B用の環境変数（*_JOB00B）が不足している場合、変数名を示すエラーになり、T_BATCH_LOGへ記録しない", async () => {
    delete process.env.AZURE_CLIENT_SECRET_JOB00B;

    const { job00SyncMasterTimerB } =
      await import("../src/functions/job00SyncMasterTimerTriggerB.js");
    const mockContext = { log: vi.fn() };

    await expect(job00SyncMasterTimerB({} as never, mockContext as never)).rejects.toThrow(
      "AZURE_CLIENT_SECRET_JOB00B",
    );
    expect(mockStartJobRun).not.toHaveBeenCalled();
  });

  it("正常系：B用の認証情報でGraphクライアントを作り、CONNECTION_ID_Bで記録・同期する", async () => {
    mockRunJob00.mockResolvedValue({ usersSynced: 4, relationsSynced: 2 });

    const { job00SyncMasterTimerB } =
      await import("../src/functions/job00SyncMasterTimerTriggerB.js");
    const mockContext = { log: vi.fn() };

    await job00SyncMasterTimerB({} as never, mockContext as never);

    // Graph認証は *_JOB00B の値（tenantId / clientId / clientSecret）
    expect(mockGetGraphClient).toHaveBeenCalledWith({
      tenantId: "tenant-b",
      clientId: "client-b",
      clientSecret: "super-secret-value-should-never-leak",
    });
    // T_BATCH_LOG：job_nameは既存と同じ"JOB-00"、connection_idはCONNECTION_ID_B
    expect(mockStartJobRun).toHaveBeenCalledWith("JOB-00", expect.any(String), CONNECTION_ID_B);
    // runJob00へもCONNECTION_ID_B（Aの固定値ではない）
    expect(mockRunJob00).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: CONNECTION_ID_B }),
    );
    expect(CONNECTION_ID_B).not.toBe(DEFAULT_CONNECTION_ID);
    expect(mockFinishJobRunSuccess).toHaveBeenCalledWith(1, expect.any(String));
    expect(mockContext.log).toHaveBeenCalledWith(expect.stringContaining("usersSynced=4"));

    const startOrder = mockStartJobRun.mock.invocationCallOrder[0] ?? -1;
    const runOrder = mockRunJob00.mock.invocationCallOrder[0] ?? -1;
    const successOrder = mockFinishJobRunSuccess.mock.invocationCallOrder[0] ?? -1;
    expect(startOrder).toBeLessThan(runOrder);
    expect(runOrder).toBeLessThan(successOrder);
  });

  it("runJob00失敗：FAILEDを記録し、元の例外をrethrowする", async () => {
    mockRunJob00.mockRejectedValue(new Error("Graph失敗（テスト用）"));

    const { job00SyncMasterTimerB } =
      await import("../src/functions/job00SyncMasterTimerTriggerB.js");
    const mockContext = { log: vi.fn() };

    await expect(job00SyncMasterTimerB({} as never, mockContext as never)).rejects.toThrow(
      "Graph失敗（テスト用）",
    );
    expect(mockFinishJobRunFailed).toHaveBeenCalledWith(
      1,
      expect.any(String),
      "Graph失敗（テスト用）",
    );
    expect(mockFinishJobRunSuccess).not.toHaveBeenCalled();
  });
});
