import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

/**
 * job06ManagerDigestTimerTrigger.ts（Timer Trigger）の統合テスト。
 * 旧notificationBatchTimerTrigger.test.tsの該当部分を分離・移設したもの。
 */

const mockGetAzureSqlPool = vi.fn();
vi.mock("../src/lib/azureSqlConnection", () => ({
  getAzureSqlPool: (...args: unknown[]) => mockGetAzureSqlPool(...args),
}));

vi.mock("@azure/communication-email", () => ({
  EmailClient: vi.fn().mockImplementation(function (this: { beginSend: unknown }) {
    this.beginSend = vi.fn();
  }),
}));

vi.mock("@azure/identity", () => ({
  DefaultAzureCredential: vi.fn().mockImplementation(function (this: object) {}),
  // EmailServiceの既定資格情報がManagedIdentityCredentialへ変わったため、
  // モックにも追加する（既存のアサーションは変更していない）。
  ManagedIdentityCredential: vi.fn().mockImplementation(function (this: object) {}),
}));

describe("job06ManagerDigestTimer（Timer Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  it("Trigger登録：cronが基本設計書の起動時刻（02:00 JST想定）と一致する", async () => {
    const appTimerSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, timer: appTimerSpy } };
    });

    await import("../src/functions/job06ManagerDigestTimerTrigger.js");

    expect(appTimerSpy).toHaveBeenCalledWith(
      "job06ManagerDigestTimer",
      expect.objectContaining({ schedule: "0 0 2 * * *" }),
    );
  });

  it("固定Connection IDを渡さず、runJob06ManagerDigestの結果（各ダイジェストのconnectionId）をそのまま送信処理へ渡す", async () => {
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    process.env.ACS_ENDPOINT = "https://example.communication.azure.com";
    process.env.ACS_EMAIL_SENDER = "noreply@example.com";
    const request = {
      input: vi.fn(function (this: unknown) {
        return this;
      }),
      query: vi.fn(async () => ({ recordset: [] })),
    };
    mockGetAzureSqlPool.mockResolvedValue({ request: vi.fn(() => request) });

    const sendSpy = vi.fn(async () => ({
      sentCount: 0,
      skippedDuplicateCount: 0,
      failedItems: [],
    }));
    const digestResult = {
      digests: [{ managerUserId: "mgr-b", connectionId: "conn-bbbbbbbb", candidates: [] }],
    };
    vi.doMock("../src/jobs/job06ManagerDigest", () => ({
      runJob06ManagerDigest: vi.fn(async () => digestResult),
      sendManagerDigestNotifications: sendSpy,
    }));

    const { job06ManagerDigestTimer } =
      await import("../src/functions/job06ManagerDigestTimerTrigger.js");
    await job06ManagerDigestTimer({} as never, { log: vi.fn() } as never);

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const args = sendSpy.mock.calls[0] as unknown as unknown[];
    expect(args).toHaveLength(4); // 固定Connection IDの第5引数は廃止
    expect(args[2]).toBe(digestResult);
    expect(args).not.toContain(DEFAULT_CONNECTION_ID);
  });

  it("環境変数AZURE_SQL_SERVER/AZURE_SQL_DATABASEが未設定の場合、明確なエラーになる", async () => {
    delete process.env.AZURE_SQL_SERVER;
    delete process.env.AZURE_SQL_DATABASE;
    process.env.ACS_ENDPOINT = "https://example.communication.azure.com";
    process.env.ACS_EMAIL_SENDER = "noreply@example.com";

    const { job06ManagerDigestTimer } =
      await import("../src/functions/job06ManagerDigestTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job06ManagerDigestTimer({} as never, mockContext as never)).rejects.toThrow(
      "AZURE_SQL_SERVER",
    );
  });

  it("環境変数ACS_ENDPOINT/ACS_EMAIL_SENDERが未設定の場合、明確なエラーになる", async () => {
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    delete process.env.ACS_ENDPOINT;
    delete process.env.ACS_EMAIL_SENDER;

    const { job06ManagerDigestTimer } =
      await import("../src/functions/job06ManagerDigestTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job06ManagerDigestTimer({} as never, mockContext as never)).rejects.toThrow(
      "ACS_ENDPOINT",
    );
  });
});
