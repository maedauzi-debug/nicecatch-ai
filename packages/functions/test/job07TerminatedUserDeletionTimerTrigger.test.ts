import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetAzureSqlPool = vi.fn();
vi.mock("../src/lib/azureSqlConnection", () => ({
  getAzureSqlPool: (...args: unknown[]) => mockGetAzureSqlPool(...args),
}));

const mockRunJob07 = vi.fn();
vi.mock("../src/jobs/job07TerminatedUserDeletion", () => ({
  runJob07TerminatedUserDeletion: (...args: unknown[]) => mockRunJob07(...args),
}));

describe("job07TerminatedUserDeletionTimer（Timer Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env = { ...originalEnv };
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
  });

  it("Trigger登録：cronが基本設計書の起動時刻（02:10 JST想定）と一致する", async () => {
    const appTimerSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, timer: appTimerSpy } };
    });

    await import("../src/functions/job07TerminatedUserDeletionTimerTrigger.js");

    expect(appTimerSpy).toHaveBeenCalledWith(
      "job07TerminatedUserDeletionTimer",
      expect.objectContaining({ schedule: "0 10 2 * * *" }),
    );
  });

  it("環境変数AZURE_SQL_SERVER/AZURE_SQL_DATABASEが未設定の場合、明確なエラーになる", async () => {
    delete process.env.AZURE_SQL_SERVER;
    delete process.env.AZURE_SQL_DATABASE;
    // runJob07TerminatedUserDeletionは業務ロジックとしてモック済みのため、実際に
    // Repositoryのメソッドを呼ばせることで、getPool()内の検証を発火させる。
    mockRunJob07.mockImplementation(
      async (userRepo: { findDisabledUserIds: () => Promise<string[]> }) => {
        await userRepo.findDisabledUserIds();
        return { deletedCandidateIds: [], failedItems: [] };
      },
    );

    const { job07TerminatedUserDeletionTimer } =
      await import("../src/functions/job07TerminatedUserDeletionTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(
      job07TerminatedUserDeletionTimer({} as never, mockContext as never),
    ).rejects.toThrow("AZURE_SQL_SERVER");
  });

  it("正常系：runJob07TerminatedUserDeletionの結果がログ出力される", async () => {
    mockRunJob07.mockResolvedValue({ deletedCandidateIds: [10], failedItems: [] });

    const { job07TerminatedUserDeletionTimer } =
      await import("../src/functions/job07TerminatedUserDeletionTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job07TerminatedUserDeletionTimer({} as never, mockContext as never);

    expect(mockRunJob07).toHaveBeenCalledTimes(1);
    expect(mockContext.log).toHaveBeenCalledWith(expect.stringContaining("deleted=1"));
  });
});
