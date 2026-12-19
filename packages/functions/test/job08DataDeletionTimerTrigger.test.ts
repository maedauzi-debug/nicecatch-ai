import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetAzureSqlPool = vi.fn();
vi.mock("../src/lib/azureSqlConnection", () => ({
  getAzureSqlPool: (...args: unknown[]) => mockGetAzureSqlPool(...args),
}));

const mockRunJob08 = vi.fn();
vi.mock("../src/jobs/job08DataDeletion", () => ({
  runJob08DataDeletion: (...args: unknown[]) => mockRunJob08(...args),
}));

describe("job08DataDeletionTimer（Timer Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env = { ...originalEnv };
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
  });

  it("Trigger登録：cronが基本設計書の起動時刻（02:20 JST想定）と一致する", async () => {
    const appTimerSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, timer: appTimerSpy } };
    });

    await import("../src/functions/job08DataDeletionTimerTrigger.js");

    expect(appTimerSpy).toHaveBeenCalledWith(
      "job08DataDeletionTimer",
      expect.objectContaining({ schedule: "0 20 2 * * *" }),
    );
  });

  it("環境変数AZURE_SQL_SERVER/AZURE_SQL_DATABASEが未設定の場合、明確なエラーになる", async () => {
    delete process.env.AZURE_SQL_SERVER;
    delete process.env.AZURE_SQL_DATABASE;
    // runJob08DataDeletionは業務ロジックとしてモック済みのため、実際に
    // Repositoryのメソッドを呼ばせることで、getPool()内の検証を発火させる。
    mockRunJob08.mockImplementation(
      async (repo: { deleteByMessageDateBefore: (b: string) => Promise<number[]> }) => {
        await repo.deleteByMessageDateBefore("2026-01-01T00:00:00.000Z");
        return { deletedCandidateIds: [], failedItems: [] };
      },
    );

    const { job08DataDeletionTimer } =
      await import("../src/functions/job08DataDeletionTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job08DataDeletionTimer({} as never, mockContext as never)).rejects.toThrow(
      "AZURE_SQL_SERVER",
    );
  });

  it("正常系：runJob08DataDeletionの結果がログ出力される", async () => {
    mockRunJob08.mockResolvedValue({ deletedCandidateIds: [1, 2, 3], failedItems: [] });

    const { job08DataDeletionTimer } =
      await import("../src/functions/job08DataDeletionTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job08DataDeletionTimer({} as never, mockContext as never);

    expect(mockRunJob08).toHaveBeenCalledTimes(1);
    expect(mockContext.log).toHaveBeenCalledWith(expect.stringContaining("deleted=3"));
  });
});
