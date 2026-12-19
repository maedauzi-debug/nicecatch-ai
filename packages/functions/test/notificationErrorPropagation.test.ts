/**
 * 失敗理由の伝播（NotificationService → JOB-04/JOB-06のfailedItems）のテスト。
 *
 * 【検証したいこと】JOB-04が「sent=0 skipped=0 failed=2」しか記録せず、
 * ACSが401を返していた事実がログからもDBからも追えなかった。情報が失われていた箇所は
 *   notificationService.ts:105-107 の空catch（履歴記録の失敗）
 *   job04DailyNotification.ts:144 の result.error 破棄
 *   job06ManagerDigest.ts:165 の同様の破棄
 * である。ここでは、失敗の種別・HTTPステータス・エラーコードが呼び出し元まで
 * 到達すること、そして機密情報が混入しないことを固定する。
 *
 * 【このテストは外部へ接続しない】EmailServiceはモックで、実際のACS呼び出しも
 * getToken()も行わない。実在の宛先へ送信する経路はテストに含まれない。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { RestError } from "@azure/core-rest-pipeline";
import { CredentialUnavailableError } from "@azure/identity";
import { NotificationService } from "../src/lib/notificationService";
import type { EmailService } from "../src/lib/emailService";
import type { NotificationHistoryRepository } from "../src/repositories/notificationHistoryRepository";

const CONN = "test-connection";

function makeHistoryRepository(overrides: Partial<NotificationHistoryRepository> = {}) {
  return {
    existsByBusinessKey: vi.fn(async () => false),
    insertHistory: vi.fn(async () => true),
    ...overrides,
  } as unknown as NotificationHistoryRepository;
}

function makeRequest() {
  return {
    connectionId: CONN,
    notificationType: "JOB04_DAILY_NOTIFICATION",
    recipientUserId: "user-1",
    recipientEmail: "to@example.com",
    businessDate: "2026-10-09",
    subject: "件名",
    plainText: "本文",
    html: "<p>本文</p>",
  };
}

describe("NotificationService：失敗情報を戻り値へ載せる", () => {
  it("ACSの401（RestError）で errorInfo に acs_rejected と 401 が入る", async () => {
    const emailService = {
      send: vi.fn(async () => {
        throw new RestError("Unauthorized", { statusCode: 401, code: "Unauthorized" });
      }),
    } as unknown as EmailService;
    const service = new NotificationService(emailService, makeHistoryRepository());

    const result = await service.notify(makeRequest());

    expect(result.outcome).toBe("failed");
    if (result.outcome !== "failed") throw new Error("unreachable");
    // 既存のreasonの値は変えない。
    expect(result.reason).toBe("email_service_error");
    expect(result.errorInfo?.errorKind).toBe("acs_rejected");
    expect(result.errorInfo?.httpStatus).toBe(401);
    expect(result.errorInfo?.errorCode).toBe("Unauthorized");
  });

  it("資格情報の取得失敗で errorInfo に auth_token_failure が入る", async () => {
    const emailService = {
      send: vi.fn(async () => {
        throw new CredentialUnavailableError("ManagedIdentityCredential is unavailable");
      }),
    } as unknown as EmailService;
    const service = new NotificationService(emailService, makeHistoryRepository());

    const result = await service.notify(makeRequest());

    if (result.outcome !== "failed") throw new Error("unreachable");
    expect(result.reason).toBe("email_service_error");
    expect(result.errorInfo?.errorKind).toBe("auth_token_failure");
  });

  it("poller失敗系で errorInfo に send_operation_failed が入る", async () => {
    const emailService = {
      send: vi.fn(async () => {
        throw new Error("The long-running operation has failed. EmailDropped. detail");
      }),
    } as unknown as EmailService;
    const service = new NotificationService(emailService, makeHistoryRepository());

    const result = await service.notify(makeRequest());

    if (result.outcome !== "failed") throw new Error("unreachable");
    expect(result.errorInfo?.errorKind).toBe("send_operation_failed");
    expect(result.errorInfo?.errorCode).toBe("EmailDropped");
  });

  it("FAILED履歴の記録に失敗した場合、握りつぶさず historyWriteFailed=true を返す", async () => {
    // 従来は空のcatchで、DBに痕跡が無いことを誰も知れなかった。
    const emailService = {
      send: vi.fn(async () => {
        throw new RestError("Unauthorized", { statusCode: 401 });
      }),
    } as unknown as EmailService;
    const service = new NotificationService(
      emailService,
      makeHistoryRepository({
        insertHistory: vi.fn(async () => {
          throw new Error("DB書き込み失敗");
        }),
      }),
    );

    const result = await service.notify(makeRequest());

    if (result.outcome !== "failed") throw new Error("unreachable");
    expect(result.reason).toBe("email_service_error");
    expect(result.historyWriteFailed).toBe(true);
    // 元の送信エラーの情報も失われていないこと。
    expect(result.errorInfo?.errorKind).toBe("acs_rejected");
  });

  it("履歴記録が成功した場合は historyWriteFailed が false", async () => {
    const emailService = {
      send: vi.fn(async () => {
        throw new RestError("Unauthorized", { statusCode: 401 });
      }),
    } as unknown as EmailService;
    const service = new NotificationService(emailService, makeHistoryRepository());

    const result = await service.notify(makeRequest());

    if (result.outcome !== "failed") throw new Error("unreachable");
    expect(result.historyWriteFailed).toBe(false);
  });

  it("成功時はACSの操作IDを戻り値に載せる", async () => {
    const emailService = {
      send: vi.fn(async () => ({ id: "acs-op-12345", status: "Succeeded" })),
    } as unknown as EmailService;
    const service = new NotificationService(emailService, makeHistoryRepository());

    const result = await service.notify(makeRequest());

    expect(result.outcome).toBe("sent");
    if (result.outcome !== "sent") throw new Error("unreachable");
    expect(result.operationId).toBe("acs-op-12345");
  });

  it("既存のスキップ条件が維持されている：recipientEmailが空なら invalid_email（履歴も書かない）", async () => {
    const insertHistory = vi.fn(async () => true);
    const emailService = { send: vi.fn() } as unknown as EmailService;
    const service = new NotificationService(emailService, makeHistoryRepository({ insertHistory }));

    const result = await service.notify({ ...makeRequest(), recipientEmail: null });

    if (result.outcome !== "failed") throw new Error("unreachable");
    expect(result.reason).toBe("invalid_email");
    expect(insertHistory).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("既存の重複条件が維持されている：履歴があれば skipped_duplicate で送信しない", async () => {
    const emailService = { send: vi.fn() } as unknown as EmailService;
    const service = new NotificationService(
      emailService,
      makeHistoryRepository({ existsByBusinessKey: vi.fn(async () => true) }),
    );

    const result = await service.notify(makeRequest());

    expect(result.outcome).toBe("skipped_duplicate");
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("戻り値に宛先メールアドレス・メール本文が含まれない", async () => {
    const emailService = {
      send: vi.fn(async () => {
        throw new RestError("Unauthorized", { statusCode: 401, code: "Unauthorized" });
      }),
    } as unknown as EmailService;
    const service = new NotificationService(emailService, makeHistoryRepository());

    const result = await service.notify(makeRequest());
    if (result.outcome !== "failed") throw new Error("unreachable");

    // errorInfo（ログへ出す対象）に機密情報が無いこと。
    const serialized = JSON.stringify(result.errorInfo);
    expect(serialized).not.toContain("to@example.com");
    expect(serialized).not.toContain("本文");
  });
});

describe("JOB-04：failedItems へ明細が伝播する", () => {
  /** runJob04DailyNotificationに必要な最小のモックを組み立てる */
  async function runWithNotifyResult(notifyResult: unknown) {
    const { runJob04DailyNotification } = await import("../src/jobs/job04DailyNotification.js");
    const userRepository = {
      findMailByUserId: vi.fn(async () => "to@example.com"),
    } as unknown as Parameters<typeof runJob04DailyNotification>[0];
    const notificationService = {
      notify: vi.fn(async () => notifyResult),
    } as unknown as Parameters<typeof runJob04DailyNotification>[1];

    return runJob04DailyNotification(
      userRepository,
      notificationService,
      [
        { candidateId: 101, actorUserId: "user-1", connectionId: CONN },
        { candidateId: 102, actorUserId: "user-1", connectionId: CONN },
      ],
      "2026-10-09",
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ACSの401が errorKind・httpStatus・errorCode・候補IDとして残る", async () => {
    const result = await runWithNotifyResult({
      outcome: "failed",
      reason: "email_service_error",
      errorInfo: {
        errorKind: "acs_rejected",
        httpStatus: 401,
        errorCode: "Unauthorized",
        requestId: "req-1",
      },
      historyWriteFailed: false,
    });

    expect(result.sentCount).toBe(0);
    expect(result.failedItems).toHaveLength(1);
    const item = result.failedItems[0]!;
    expect(item.recipientUserId).toBe("user-1");
    expect(item.reason).toBe("email_service_error");
    expect(item.errorKind).toBe("acs_rejected");
    expect(item.httpStatus).toBe(401);
    expect(item.errorCode).toBe("Unauthorized");
    expect(item.requestId).toBe("req-1");
    expect(item.historyWriteFailed).toBe(false);
    // 原因追跡のため、どの候補の通知だったかを残す。
    expect(item.candidateIds).toEqual([101, 102]);
  });

  it("認証失敗も区別して残る", async () => {
    const result = await runWithNotifyResult({
      outcome: "failed",
      reason: "email_service_error",
      errorInfo: { errorKind: "auth_token_failure", errorCode: "CredentialUnavailableError" },
    });

    expect(result.failedItems[0]!.errorKind).toBe("auth_token_failure");
  });

  it("成功時は sentCount が増え、failedItems は空", async () => {
    const result = await runWithNotifyResult({ outcome: "sent", operationId: "acs-op-1" });

    expect(result.sentCount).toBe(1);
    expect(result.failedItems).toHaveLength(0);
  });

  it("重複時は skippedDuplicateCount が増える（既存挙動の維持）", async () => {
    const result = await runWithNotifyResult({ outcome: "skipped_duplicate" });

    expect(result.skippedDuplicateCount).toBe(1);
    expect(result.sentCount).toBe(0);
    expect(result.failedItems).toHaveLength(0);
  });

  it("failedItems に宛先メールアドレスが含まれない（宛先はユーザーIDで識別）", async () => {
    const result = await runWithNotifyResult({
      outcome: "failed",
      reason: "email_service_error",
      errorInfo: { errorKind: "acs_rejected", httpStatus: 401 },
    });

    expect(JSON.stringify(result.failedItems)).not.toContain("to@example.com");
  });
});
