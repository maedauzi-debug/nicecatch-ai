import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

/**
 * job01VerificationHttpTrigger.ts（HTTP Trigger）の統合テスト。
 *
 * 【このテストの範囲】実際のAzure SQL接続・Graph API接続は行わない
 * （この開発環境から実施不可能なため、notificationBatchTimerTrigger.test.tsと
 * 同じ方針）。azureSqlConnection.getAzureSqlPool・getGraphClient・runJob01を
 * モックし、Triggerの配線ロジック（呼び出しの型・引数の整合性・エラー処理・
 * Secret非漏洩）のみを検証する。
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

/**
 * mssqlのConnectionPool.request().query()チェーンを模した最小限のモック。
 * userRepository.findGuestUserIds()がTrigger内で
 * 直接呼ばれるようになったため、userRepository.test.tsと同じパターンで用意する。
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

describe("job01Verification（HTTP Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    process.env.AZURE_TENANT_ID_JOB01 = "tenant-test";
    process.env.AZURE_CLIENT_ID_JOB01 = "client-test";
    process.env.AZURE_CLIENT_SECRET_JOB01 = "super-secret-value-should-never-leak";
    mockGetGraphClient.mockReturnValue({});
    mockGetAzureSqlPool.mockResolvedValue(makeMockSqlPool([]));
  });

  it("Trigger登録：authLevelがfunction、methodsにPOSTを含む", async () => {
    const appHttpSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, http: appHttpSpy } };
    });

    await import("../src/functions/job01VerificationHttpTrigger.js");

    expect(appHttpSpy).toHaveBeenCalledWith(
      "job01Verification",
      expect.objectContaining({
        methods: expect.arrayContaining(["POST"]),
        authLevel: "function",
      }),
    );
  });

  it("正常時：runJob01が正しい引数で呼ばれ、200と結果が返る", async () => {
    mockRunJob01.mockResolvedValue({
      channelsProcessed: 2,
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

    const { job01Verification } = await import("../src/functions/job01VerificationHttpTrigger.js");
    const mockContext = { log: vi.fn(), error: vi.fn() };

    const response = await job01Verification({} as never, mockContext as never);

    expect(mockRunJob01).toHaveBeenCalledWith(
      expect.objectContaining({
        selfReviewPeriodDays: 3,
        client: expect.any(Object),
        connectionId: DEFAULT_CONNECTION_ID,
      }),
    );
    expect(response.status).toBe(200);
    expect((response.jsonBody as { channelsProcessed: number }).channelsProcessed).toBe(2);
  });

  it("環境変数AZURE_CLIENT_SECRET未設定時：500を返し、レスポンスにSecret値を含まない", async () => {
    delete process.env.AZURE_CLIENT_SECRET_JOB01;

    const { job01Verification } = await import("../src/functions/job01VerificationHttpTrigger.js");
    const mockContext = { log: vi.fn(), error: vi.fn() };

    const response = await job01Verification({} as never, mockContext as never);

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.jsonBody)).not.toContain("super-secret-value-should-never-leak");
    expect(mockRunJob01).not.toHaveBeenCalled();
  });

  it("重要：M_USERのゲストユーザーがguestCheckerへ正しく反映される", async () => {
    mockGetAzureSqlPool.mockResolvedValue(makeMockSqlPool([{ user_id: "guest-001" }]));
    mockRunJob01.mockResolvedValue({ channelsProcessed: 0, perChannelResults: [] });

    const { job01Verification } = await import("../src/functions/job01VerificationHttpTrigger.js");
    const mockContext = { log: vi.fn(), error: vi.fn() };

    await job01Verification({} as never, mockContext as never);

    const callArgs = mockRunJob01.mock.calls[0]?.[0] as {
      guestChecker: { isGuest(id: string): boolean };
    };
    expect(callArgs.guestChecker.isGuest("guest-001")).toBe(true);
    expect(callArgs.guestChecker.isGuest("member-001")).toBe(false);
  });

  it("M_USERにゲストが存在しない場合、guestCheckerは誰もゲストと判定しない", async () => {
    mockGetAzureSqlPool.mockResolvedValue(makeMockSqlPool([]));
    mockRunJob01.mockResolvedValue({ channelsProcessed: 0, perChannelResults: [] });

    const { job01Verification } = await import("../src/functions/job01VerificationHttpTrigger.js");
    const mockContext = { log: vi.fn(), error: vi.fn() };

    await job01Verification({} as never, mockContext as never);

    const callArgs = mockRunJob01.mock.calls[0]?.[0] as {
      guestChecker: { isGuest(id: string): boolean };
    };
    expect(callArgs.guestChecker.isGuest("anyone")).toBe(false);
  });

  it("runJob01が例外を投げた場合：既存エラーを握り潰さず500を返し、握り潰さず記録する（Secretは含まない）", async () => {
    mockRunJob01.mockRejectedValue(new Error("Graph API呼び出し失敗（テスト用）"));

    const { job01Verification } = await import("../src/functions/job01VerificationHttpTrigger.js");
    const mockContext = { log: vi.fn(), error: vi.fn() };

    const response = await job01Verification({} as never, mockContext as never);

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.jsonBody)).not.toContain("super-secret-value-should-never-leak");
    expect(mockContext.error).toHaveBeenCalled();
    // contextへのエラー記録内容にもSecret値が含まれていないことを確認する。
    const errorCallArgs = mockContext.error.mock.calls.map((c) => String(c[0])).join(" ");
    expect(errorCallArgs).not.toContain("super-secret-value-should-never-leak");
  });
});
