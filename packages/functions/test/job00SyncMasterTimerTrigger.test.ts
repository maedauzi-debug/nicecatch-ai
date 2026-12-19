import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

/**
 * job00SyncMasterTimerTrigger.ts（Timer Trigger）の統合テスト。
 *
 * 【このテストの範囲】job01VerificationHttpTrigger.test.tsと同じ方針。
 * 実際のAzure SQL接続・Graph API接続は行わず、配線ロジック（環境変数検証・
 * Trigger登録・cron値・T_BATCH_LOG依存制御の呼び出し順序）のみを検証する。
 *
 * 【AzureSqlBatchLogRepositoryのモック方針】SQLクエリレベルではなく、
 * Repositoryクラス自体をモックする。startJobRun/finishJobRunSuccess/
 * finishJobRunFailedという複数ステップの呼び出し順序・引数を検証したいため、
 * 実際のmssqlクエリ結果を模すより、この方が意図が明確になる。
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
  // アロー関数はnewで呼び出せないため（JS仕様）、function式を使う
  AzureSqlBatchLogRepository: vi.fn().mockImplementation(function () {
    return {
      startJobRun: (...args: unknown[]) => mockStartJobRun(...args),
      finishJobRunSuccess: (...args: unknown[]) => mockFinishJobRunSuccess(...args),
      finishJobRunFailed: (...args: unknown[]) => mockFinishJobRunFailed(...args),
    };
  }),
}));

describe("job00SyncMasterTimer（Timer Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env = { ...originalEnv };
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    process.env.AZURE_TENANT_ID = "tenant-test";
    process.env.AZURE_CLIENT_ID = "client-test";
    process.env.AZURE_CLIENT_SECRET = "super-secret-value-should-never-leak";
    mockGetGraphClient.mockReturnValue({});
    mockStartJobRun.mockResolvedValue(1);
    mockFinishJobRunSuccess.mockResolvedValue(undefined);
    mockFinishJobRunFailed.mockResolvedValue(undefined);
  });

  it("Trigger登録：cronが基本設計書の起動時刻（00:50 JST想定）と一致する", async () => {
    const appTimerSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, timer: appTimerSpy } };
    });

    await import("../src/functions/job00SyncMasterTimerTrigger.js");

    expect(appTimerSpy).toHaveBeenCalledWith(
      "job00SyncMasterTimer",
      expect.objectContaining({ schedule: "0 50 0 * * *" }),
    );
  });

  it("Graph認証に必要な環境変数が不足している場合、明確なエラーになる", async () => {
    delete process.env.AZURE_TENANT_ID;

    const { job00SyncMasterTimer } =
      await import("../src/functions/job00SyncMasterTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job00SyncMasterTimer({} as never, mockContext as never)).rejects.toThrow(
      "AZURE_TENANT_ID",
    );
    // 環境変数チェックはT_BATCH_LOG記録より前に行われるため、startJobRunは呼ばれない
    expect(mockStartJobRun).not.toHaveBeenCalled();
  });

  it("環境変数AZURE_SQL_SERVER/AZURE_SQL_DATABASEが未設定の場合、明確なエラーになる", async () => {
    delete process.env.AZURE_SQL_SERVER;
    delete process.env.AZURE_SQL_DATABASE;
    // runJob00は業務ロジックとしてモック済みのため、実際にRepositoryのメソッドを
    // 呼ばせることで、getPool()内のAZURE_SQL_SERVER検証を発火させる。
    // （T_BATCH_LOG側はAzureSqlBatchLogRepository自体をモックしているため、
    // この経路のgetPool検証はrunJob00に渡されるuserRepository経由で確認する）
    mockRunJob00.mockImplementation(
      async (params: {
        userRepository: { upsertUser: (u: unknown, s: string) => Promise<void> };
      }) => {
        await params.userRepository.upsertUser(
          { userId: "u1", displayName: "d", isGuest: false, accountEnabled: true, mail: null },
          "2026-01-01T00:00:00.000Z",
        );
        return { usersSynced: 0, relationsSynced: 0 };
      },
    );

    const { job00SyncMasterTimer } =
      await import("../src/functions/job00SyncMasterTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job00SyncMasterTimer({} as never, mockContext as never)).rejects.toThrow(
      "AZURE_SQL_SERVER",
    );
  });

  it("正常系：runJob00の結果がログ出力され、RUNNING→SUCCESSの順でT_BATCH_LOGへ記録される", async () => {
    mockRunJob00.mockResolvedValue({ usersSynced: 5, relationsSynced: 3 });

    const { job00SyncMasterTimer } =
      await import("../src/functions/job00SyncMasterTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job00SyncMasterTimer({} as never, mockContext as never);

    expect(mockRunJob00).toHaveBeenCalledTimes(1);
    expect(mockContext.log).toHaveBeenCalledWith(expect.stringContaining("usersSynced=5"));
    // runJob00のパラメータ化後も、Aテナント用Triggerは従来と同じ固定Connection IDを渡す
    expect(mockRunJob00).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: DEFAULT_CONNECTION_ID }),
    );

    // T_BATCH_LOG.connection_id（NOT NULL）のため、暫定の固定Connection IDを渡す
    expect(mockStartJobRun).toHaveBeenCalledWith(
      "JOB-00",
      expect.any(String),
      DEFAULT_CONNECTION_ID,
    );
    expect(mockFinishJobRunSuccess).toHaveBeenCalledWith(1, expect.any(String));
    expect(mockFinishJobRunFailed).not.toHaveBeenCalled();

    // startJobRun→runJob00→finishJobRunSuccessの順序であることを確認
    const startOrder = mockStartJobRun.mock.invocationCallOrder[0] ?? -1;
    const runOrder = mockRunJob00.mock.invocationCallOrder[0] ?? -1;
    const successOrder = mockFinishJobRunSuccess.mock.invocationCallOrder[0] ?? -1;
    expect(startOrder).toBeLessThan(runOrder);
    expect(runOrder).toBeLessThan(successOrder);
  });

  it("RUNNING INSERT失敗：T_BATCH_LOGへ記録できない場合、runJob00を呼ばずTrigger失敗", async () => {
    mockStartJobRun.mockRejectedValue(new Error("T_BATCH_LOG接続エラー"));

    const { job00SyncMasterTimer } =
      await import("../src/functions/job00SyncMasterTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job00SyncMasterTimer({} as never, mockContext as never)).rejects.toThrow(
      "T_BATCH_LOG接続エラー",
    );
    expect(mockRunJob00).not.toHaveBeenCalled();
  });

  it("runJob00失敗：FAILED UPDATEが呼ばれ、元の例外がrethrowされる", async () => {
    mockRunJob00.mockRejectedValue(new Error("Graph APIエラー（テスト用）"));

    const { job00SyncMasterTimer } =
      await import("../src/functions/job00SyncMasterTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job00SyncMasterTimer({} as never, mockContext as never)).rejects.toThrow(
      "Graph APIエラー（テスト用）",
    );
    expect(mockFinishJobRunFailed).toHaveBeenCalledWith(
      1,
      expect.any(String),
      "Graph APIエラー（テスト用）",
    );
    expect(mockFinishJobRunSuccess).not.toHaveBeenCalled();
  });

  it("SUCCESS UPDATE失敗：runJob00は成功したがTriggerは失敗扱いになる", async () => {
    mockRunJob00.mockResolvedValue({ usersSynced: 5, relationsSynced: 3 });
    mockFinishJobRunSuccess.mockRejectedValue(new Error("T_BATCH_LOG更新エラー"));

    const { job00SyncMasterTimer } =
      await import("../src/functions/job00SyncMasterTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job00SyncMasterTimer({} as never, mockContext as never)).rejects.toThrow(
      "T_BATCH_LOG更新エラー",
    );
  });

  it("FAILED UPDATE失敗：元のrunJob00例外を握りつぶさずrethrowする", async () => {
    mockRunJob00.mockRejectedValue(new Error("元の業務例外"));
    mockFinishJobRunFailed.mockRejectedValue(new Error("T_BATCH_LOG FAILED更新エラー"));

    const { job00SyncMasterTimer } =
      await import("../src/functions/job00SyncMasterTimerTrigger.js");
    const mockContext = { log: vi.fn(), error: vi.fn() };

    // FAILED更新自体が失敗しても、元の業務例外がそのまま投げられること
    await expect(job00SyncMasterTimer({} as never, mockContext as never)).rejects.toThrow(
      "元の業務例外",
    );
  });
});
