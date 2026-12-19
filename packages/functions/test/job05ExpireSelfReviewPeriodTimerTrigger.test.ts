import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetAzureSqlPool = vi.fn();
vi.mock("../src/lib/azureSqlConnection", () => ({
  getAzureSqlPool: (...args: unknown[]) => mockGetAzureSqlPool(...args),
}));

const mockRunJob05 = vi.fn();
vi.mock("../src/jobs/job05ExpireSelfReviewPeriod", () => ({
  runJob05ExpireSelfReviewPeriod: (...args: unknown[]) => mockRunJob05(...args),
}));

describe("job05ExpireSelfReviewPeriodTimer（Timer Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env = { ...originalEnv };
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
  });

  it("Trigger登録：cronが基本設計書の起動時刻（01:45 JST想定）と一致する", async () => {
    const appTimerSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, timer: appTimerSpy } };
    });

    await import("../src/functions/job05ExpireSelfReviewPeriodTimerTrigger.js");

    expect(appTimerSpy).toHaveBeenCalledWith(
      "job05ExpireSelfReviewPeriodTimer",
      expect.objectContaining({ schedule: "0 45 1 * * *" }),
    );
  });

  it("環境変数AZURE_SQL_SERVER/AZURE_SQL_DATABASEが未設定の場合、明確なエラーになる", async () => {
    delete process.env.AZURE_SQL_SERVER;
    delete process.env.AZURE_SQL_DATABASE;
    // runJob05ExpireSelfReviewPeriodは業務ロジックとしてモック済みのため、実際に
    // Repositoryのメソッドを呼ばせることで、getPool()内の検証を発火させる。
    mockRunJob05.mockImplementation(
      async (repo: { findPendingSelfReviewPastDeadline: (n: string) => Promise<unknown> }) => {
        await repo.findPendingSelfReviewPastDeadline("2026-01-01T00:00:00.000Z");
        return { transitionedCandidateIds: [], failedItems: [] };
      },
    );

    const { job05ExpireSelfReviewPeriodTimer } =
      await import("../src/functions/job05ExpireSelfReviewPeriodTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(
      job05ExpireSelfReviewPeriodTimer({} as never, mockContext as never),
    ).rejects.toThrow("AZURE_SQL_SERVER");
  });

  it("正常系：runJob05ExpireSelfReviewPeriodの結果がログ出力される", async () => {
    mockRunJob05.mockResolvedValue({ transitionedCandidateIds: [1, 2], failedItems: [] });

    const { job05ExpireSelfReviewPeriodTimer } =
      await import("../src/functions/job05ExpireSelfReviewPeriodTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await job05ExpireSelfReviewPeriodTimer({} as never, mockContext as never);

    expect(mockRunJob05).toHaveBeenCalledTimes(1);
    expect(mockContext.log).toHaveBeenCalledWith(expect.stringContaining("transitioned=2"));
  });
});
