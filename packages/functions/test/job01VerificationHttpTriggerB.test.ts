import { describe, it, expect, vi, beforeEach } from "vitest";
import { CONNECTION_ID_B, DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

/**
 * job01VerificationHttpTriggerB.ts（Bテナント用HTTP Trigger）のテスト。
 * job01VerificationHttpTrigger.test.tsと同じモック方針。実際のAzure SQL・Graph APIには接続しない。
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

function makeMockSqlPool(recordset: { user_id: string }[] = []) {
  const request = {
    input: vi.fn(function (this: unknown) {
      return this;
    }),
    query: vi.fn(async () => ({ recordset })),
  };
  return { request: vi.fn(() => request) };
}

describe("job01VerificationB（Bテナント用HTTP Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    process.env.AZURE_TENANT_ID_JOB01B = "tenant-test";
    process.env.AZURE_CLIENT_ID_JOB01B = "client-test";
    process.env.AZURE_CLIENT_SECRET_JOB01B = "super-secret-value-should-never-leak";
    mockGetGraphClient.mockReturnValue({});
    mockGetAzureSqlPool.mockResolvedValue(makeMockSqlPool([]));
  });

  it("Trigger登録：既存と別のFunction名で、authLevelがfunction、methodsにPOSTを含む", async () => {
    vi.resetModules();
    const appHttpSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, http: appHttpSpy } };
    });

    await import("../src/functions/job01VerificationHttpTriggerB.js");

    expect(appHttpSpy).toHaveBeenCalledWith(
      "job01VerificationB",
      expect.objectContaining({
        methods: expect.arrayContaining(["POST"]),
        authLevel: "function",
      }),
    );
  });

  it("正常時：runJob01にCONNECTION_ID_Bが渡され、200と結果が返る", async () => {
    mockRunJob01.mockResolvedValue({
      channelsProcessed: 1,
      perChannelResults: [
        {
          teamId: "t1",
          channelId: "c1",
          messagesProcessed: 5,
          repliesProcessed: 1,
          piiMaskedCount: 0,
          guestExcludedCount: 0,
          candidatesRegistered: 1,
          duplicatesSkipped: 0,
          analysisFailed: 0,
          registrationFailed: 0,
        },
      ],
    });

    const { job01VerificationB } =
      await import("../src/functions/job01VerificationHttpTriggerB.js");
    const mockContext = { log: vi.fn(), error: vi.fn() };

    const response = await job01VerificationB({} as never, mockContext as never);

    expect(mockRunJob01).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionId: CONNECTION_ID_B,
        selfReviewPeriodDays: 3,
        client: expect.any(Object),
      }),
    );
    expect(CONNECTION_ID_B).not.toBe(DEFAULT_CONNECTION_ID);
    expect(response.status).toBe(200);
    expect((response.jsonBody as { channelsProcessed: number }).channelsProcessed).toBe(1);
  });

  it("A用の環境変数（Bサフィックスなし）だけが設定されていても、B用は認証情報を読まず500を返す", async () => {
    delete process.env.AZURE_TENANT_ID_JOB01B;
    delete process.env.AZURE_CLIENT_ID_JOB01B;
    delete process.env.AZURE_CLIENT_SECRET_JOB01B;
    process.env.AZURE_TENANT_ID_JOB01 = "tenant-a";
    process.env.AZURE_CLIENT_ID_JOB01 = "client-a";
    process.env.AZURE_CLIENT_SECRET_JOB01 = "secret-a-should-never-be-used";

    const { job01VerificationB } =
      await import("../src/functions/job01VerificationHttpTriggerB.js");
    const mockContext = { log: vi.fn(), error: vi.fn() };

    const response = await job01VerificationB({} as never, mockContext as never);

    expect(response.status).toBe(500);
    expect(mockGetGraphClient).not.toHaveBeenCalled();
    expect(mockRunJob01).not.toHaveBeenCalled();
    expect(String(mockContext.error.mock.calls[0]?.[0])).toContain("AZURE_TENANT_ID_JOB01B");
  });

  it("環境変数未設定時：500を返し、レスポンスにSecret値を含まない", async () => {
    delete process.env.AZURE_CLIENT_SECRET_JOB01B;

    const { job01VerificationB } =
      await import("../src/functions/job01VerificationHttpTriggerB.js");
    const mockContext = { log: vi.fn(), error: vi.fn() };

    const response = await job01VerificationB({} as never, mockContext as never);

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.jsonBody)).not.toContain("super-secret-value-should-never-leak");
    expect(mockRunJob01).not.toHaveBeenCalled();
  });

  it("runJob01が例外を投げた場合：500を返し、Secretを含めずエラーを記録する", async () => {
    mockRunJob01.mockRejectedValue(new Error("Graph API呼び出し失敗（テスト用）"));

    const { job01VerificationB } =
      await import("../src/functions/job01VerificationHttpTriggerB.js");
    const mockContext = { log: vi.fn(), error: vi.fn() };

    const response = await job01VerificationB({} as never, mockContext as never);

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.jsonBody)).not.toContain("super-secret-value-should-never-leak");
    expect(mockContext.error).toHaveBeenCalled();
    const errorCallArgs = mockContext.error.mock.calls.map((c) => String(c[0])).join(" ");
    expect(errorCallArgs).not.toContain("super-secret-value-should-never-leak");
  });
});
