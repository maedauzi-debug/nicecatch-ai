import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

/**
 * job04DailyNotificationTimerTrigger.ts（Timer Trigger）の統合テスト。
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

describe("job04DailyNotificationTimer（Timer Trigger）", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  it("Trigger登録：cronが基本設計書の起動時刻（01:40 JST想定）と一致する", async () => {
    const appTimerSpy = vi.fn();
    vi.doMock("@azure/functions", async () => {
      const actual = await vi.importActual<typeof import("@azure/functions")>("@azure/functions");
      return { ...actual, app: { ...actual.app, timer: appTimerSpy } };
    });

    await import("../src/functions/job04DailyNotificationTimerTrigger.js");

    expect(appTimerSpy).toHaveBeenCalledWith(
      "job04DailyNotificationTimer",
      expect.objectContaining({ schedule: "0 40 1 * * *" }),
    );
  });

  it("固定Connection IDではなく、各候補のT_CANDIDATE.connection_idが通知処理へ渡される", async () => {
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    process.env.ACS_ENDPOINT = "https://example.communication.azure.com";
    process.env.ACS_EMAIL_SENDER = "noreply@example.com";
    const now = new Date();
    const candidateRow = (candidateId: number, actorUserId: string, connectionId: string) => ({
      candidate_id: candidateId,
      connection_id: connectionId,
      team_id: "team-1",
      channel_id: "chan-1",
      message_id: `msg-${candidateId}`,
      signal_type: "reaction",
      actor_user_id: actorUserId,
      message_date: now,
      detected_at: now,
      self_review_deadline: now,
      action_detail: "",
      summary: "",
      evidence_text: "",
      categories: null,
      confidence: "high",
      knowledge_candidate: false,
      suggested_questions: null,
      self_use_flag: false,
      status: "pending_self_review",
      hide_reason_type: null,
      hide_reason_note: null,
      hidden_by: null,
      deleted_at: null,
    });
    const request = {
      input: vi.fn(function (this: unknown) {
        return this;
      }),
      query: vi.fn(async (text: string) =>
        text.includes("FROM T_CANDIDATE_COUNTERPART")
          ? { recordset: [] }
          : {
              recordset: [
                candidateRow(9, "user-b", "conn-bbbbbbbb"),
                candidateRow(1, "user-a", DEFAULT_CONNECTION_ID),
              ],
            },
      ),
    };
    mockGetAzureSqlPool.mockResolvedValue({ request: vi.fn(() => request) });

    const runSpy = vi.fn(async () => ({ sentCount: 0, skippedDuplicateCount: 0, failedItems: [] }));
    vi.doMock("../src/jobs/job04DailyNotification", () => ({
      runJob04DailyNotification: runSpy,
    }));

    const { job04DailyNotificationTimer } =
      await import("../src/functions/job04DailyNotificationTimerTrigger.js");
    await job04DailyNotificationTimer({} as never, { log: vi.fn() } as never);

    expect(runSpy).toHaveBeenCalledTimes(1);
    const args = runSpy.mock.calls[0] as unknown as unknown[];
    expect(args).toHaveLength(4); // 固定Connection IDの第5引数は廃止
    expect(args[2]).toEqual([
      { candidateId: 9, actorUserId: "user-b", connectionId: "conn-bbbbbbbb" },
      { candidateId: 1, actorUserId: "user-a", connectionId: DEFAULT_CONNECTION_ID },
    ]);
  });

  it("論理削除済み（deleted_at設定済み）の候補は通知対象から除外される", async () => {
    // FR-604（本人削除申請）・FR-608（退職者削除）で論理削除された候補は、物理削除まで
    // DB上に残る。その期間に通知が飛ぶと「削除したのに通知が来る」状態になるため除外する。
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    process.env.ACS_ENDPOINT = "https://example.communication.azure.com";
    process.env.ACS_EMAIL_SENDER = "noreply@example.com";
    const now = new Date();
    const row = (candidateId: number, actorUserId: string, deletedAt: Date | null) => ({
      candidate_id: candidateId,
      connection_id: DEFAULT_CONNECTION_ID,
      team_id: "team-1",
      channel_id: "chan-1",
      message_id: `msg-${candidateId}`,
      signal_type: "reaction",
      actor_user_id: actorUserId,
      message_date: now,
      detected_at: now,
      self_review_deadline: now,
      action_detail: "",
      summary: "",
      evidence_text: "",
      categories: null,
      confidence: "high",
      knowledge_candidate: false,
      suggested_questions: null,
      self_use_flag: false,
      status: "pending_self_review",
      hide_reason_type: null,
      hide_reason_note: null,
      hidden_by: null,
      deleted_at: deletedAt,
    });
    const request = {
      input: vi.fn(function (this: unknown) {
        return this;
      }),
      query: vi.fn(async (text: string) =>
        text.includes("FROM T_CANDIDATE_COUNTERPART")
          ? { recordset: [] }
          : {
              recordset: [
                row(1, "user-live", null),
                row(2, "user-deleted", now), // 論理削除済み
              ],
            },
      ),
    };
    mockGetAzureSqlPool.mockResolvedValue({ request: vi.fn(() => request) });

    const runSpy = vi.fn(async () => ({ sentCount: 0, skippedDuplicateCount: 0, failedItems: [] }));
    vi.doMock("../src/jobs/job04DailyNotification", () => ({
      runJob04DailyNotification: runSpy,
    }));

    const { job04DailyNotificationTimer } =
      await import("../src/functions/job04DailyNotificationTimerTrigger.js");
    await job04DailyNotificationTimer({} as never, { log: vi.fn() } as never);

    const args = runSpy.mock.calls[0] as unknown as unknown[];
    expect(args[2]).toEqual([
      { candidateId: 1, actorUserId: "user-live", connectionId: DEFAULT_CONNECTION_ID },
    ]);
  });

  it("環境変数AZURE_SQL_SERVER/AZURE_SQL_DATABASEが未設定の場合、明確なエラーになる", async () => {
    delete process.env.AZURE_SQL_SERVER;
    delete process.env.AZURE_SQL_DATABASE;
    process.env.ACS_ENDPOINT = "https://example.communication.azure.com";
    process.env.ACS_EMAIL_SENDER = "noreply@example.com";

    const { job04DailyNotificationTimer } =
      await import("../src/functions/job04DailyNotificationTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job04DailyNotificationTimer({} as never, mockContext as never)).rejects.toThrow(
      "AZURE_SQL_SERVER",
    );
  });

  it("環境変数ACS_ENDPOINT/ACS_EMAIL_SENDERが未設定の場合、明確なエラーになる", async () => {
    process.env.AZURE_SQL_SERVER = "sql-test.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatch";
    delete process.env.ACS_ENDPOINT;
    delete process.env.ACS_EMAIL_SENDER;

    const { job04DailyNotificationTimer } =
      await import("../src/functions/job04DailyNotificationTimerTrigger.js");
    const mockContext = { log: vi.fn() };

    await expect(job04DailyNotificationTimer({} as never, mockContext as never)).rejects.toThrow(
      "ACS_ENDPOINT",
    );
  });
});
