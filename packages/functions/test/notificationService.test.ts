import { describe, it, expect, vi, beforeEach } from "vitest";
import { NotificationService } from "../src/lib/notificationService";
import { InMemoryNotificationHistoryRepository } from "../src/repositories/notificationHistoryRepository";
import type { EmailService } from "../src/lib/emailService";
import { DEFAULT_CONNECTION_ID } from "../src/lib/defaultConnection";

const CONN = DEFAULT_CONNECTION_ID;

function makeRequest(overrides: Record<string, unknown> = {}) {
  return {
    connectionId: CONN,
    notificationType: "JOB04_DAILY_NOTIFICATION",
    recipientUserId: "u1",
    recipientEmail: "user@example.com",
    businessDate: "2026-08-27",
    subject: "件名",
    plainText: "本文",
    html: "<p>本文</p>",
    ...overrides,
  };
}

describe("NotificationService（Phase 5）", () => {
  let historyRepo: InMemoryNotificationHistoryRepository;
  let mockEmailService: { send: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    historyRepo = new InMemoryNotificationHistoryRepository();
    mockEmailService = { send: vi.fn() };
  });

  function makeService() {
    return new NotificationService(mockEmailService as unknown as EmailService, historyRepo);
  }

  it("1. 正常な通知要求でEmailServiceが呼ばれる", async () => {
    mockEmailService.send.mockResolvedValue({ id: "msg-1", status: "Succeeded" });
    const service = makeService();

    const result = await service.notify(makeRequest());

    expect(mockEmailService.send).toHaveBeenCalledTimes(1);
    // 成功時はACSの操作IDを返すようになった
    // （従来は戻り値を捨てていたため、配信状況との照合ができなかった）。
    expect(result).toEqual({ outcome: "sent", operationId: "msg-1" });
  });

  it("2. recipientEmailがNULLの場合、EmailServiceを呼ばず失敗結果を返す", async () => {
    const service = makeService();

    const result = await service.notify(makeRequest({ recipientEmail: null }));

    expect(mockEmailService.send).not.toHaveBeenCalled();
    expect(result).toEqual({ outcome: "failed", reason: "invalid_email" });
  });

  it("3. recipientEmailが空文字の場合、EmailServiceを呼ばず失敗結果を返す", async () => {
    const service = makeService();

    const result = await service.notify(makeRequest({ recipientEmail: "" }));

    expect(mockEmailService.send).not.toHaveBeenCalled();
    expect(result).toEqual({ outcome: "failed", reason: "invalid_email" });
  });

  it("4. 同一業務キーの履歴が存在する場合、重複送信しない", async () => {
    await historyRepo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:50:00Z",
      },
      CONN,
    );
    const service = makeService();

    const result = await service.notify(makeRequest());

    expect(mockEmailService.send).not.toHaveBeenCalled();
    expect(result).toEqual({ outcome: "skipped_duplicate" });
  });

  it("5. EmailService成功時、SENT履歴を記録する", async () => {
    mockEmailService.send.mockResolvedValue({ id: "msg-1", status: "Succeeded" });
    const service = makeService();

    await service.notify(makeRequest());

    const exists = await historyRepo.existsByBusinessKey(
      "JOB04_DAILY_NOTIFICATION",
      "u1",
      "2026-08-27",
    );
    expect(exists).toBe(true);
  });

  it("6. EmailService失敗時、FAILED履歴を記録する", async () => {
    mockEmailService.send.mockRejectedValue(new Error("ACS送信エラー"));
    const service = makeService();

    const result = await service.notify(makeRequest());

    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.reason).toBe("email_service_error");
    }
    // FAILED履歴が記録されていることを内部状態で確認
    const internal = (historyRepo as unknown as { records: { status: string }[] }).records;
    expect(internal).toHaveLength(1);
    expect(internal[0]?.status).toBe("FAILED");
  });

  it("7. 履歴DB登録失敗を握り潰さない", async () => {
    mockEmailService.send.mockResolvedValue({ id: "msg-1", status: "Succeeded" });
    const brokenHistoryRepo = {
      existsByBusinessKey: vi.fn(async () => false),
      insertHistory: vi.fn(async () => {
        throw new Error("DB接続エラー");
      }),
    };
    const service = new NotificationService(
      mockEmailService as unknown as EmailService,
      brokenHistoryRepo,
    );

    const result = await service.notify(makeRequest());

    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.reason).toBe("history_write_error");
    }
  });

  it("SENT・FAILEDどちらの履歴記録でも、request.connectionIdがinsertHistoryの第2引数に渡される", async () => {
    const insertHistory = vi.fn(async () => true);
    const spyHistoryRepo = { existsByBusinessKey: vi.fn(async () => false), insertHistory };
    const service = new NotificationService(
      mockEmailService as unknown as EmailService,
      spyHistoryRepo,
    );

    mockEmailService.send.mockResolvedValueOnce({ id: "msg-1", status: "Succeeded" });
    await service.notify(makeRequest({ connectionId: "conn-aaaa" }));
    mockEmailService.send.mockRejectedValueOnce(new Error("ACS送信エラー"));
    await service.notify(makeRequest({ connectionId: "conn-aaaaaa" }));

    const calls = insertHistory.mock.calls as unknown as [{ status: string }, string][];
    expect(calls).toHaveLength(2);
    expect(calls[0]?.[0].status).toBe("SENT");
    expect(calls[0]?.[1]).toBe("conn-aaaa");
    expect(calls[1]?.[0].status).toBe("FAILED");
    expect(calls[1]?.[1]).toBe("conn-aaaaaa");
  });

  it("8. notificationType・recipientUserId・businessDateの組み合わせが履歴キーとして利用される", async () => {
    mockEmailService.send.mockResolvedValue({ id: "msg-1", status: "Succeeded" });
    const service = makeService();

    await service.notify(makeRequest());

    const internal = (
      historyRepo as unknown as {
        records: { notificationType: string; recipientUserId: string; businessDate: string }[];
      }
    ).records;
    expect(internal[0]).toMatchObject({
      notificationType: "JOB04_DAILY_NOTIFICATION",
      recipientUserId: "u1",
      businessDate: "2026-08-27",
    });
  });

  it("9. 異なるbusinessDateなら重複扱いにならない", async () => {
    await historyRepo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u1",
        businessDate: "2026-08-26",
        status: "SENT",
        sentAt: "2026-08-26T00:50:00Z",
      },
      CONN,
    );
    mockEmailService.send.mockResolvedValue({ id: "msg-1", status: "Succeeded" });
    const service = makeService();

    const result = await service.notify(makeRequest({ businessDate: "2026-08-27" }));

    // 成功時はACSの操作IDを返すようになった
    // （従来は戻り値を捨てていたため、配信状況との照合ができなかった）。
    expect(result).toEqual({ outcome: "sent", operationId: "msg-1" });
  });

  it("10. 異なるrecipientUserIdなら重複扱いにならない", async () => {
    await historyRepo.insertHistory(
      {
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: "u2",
        businessDate: "2026-08-27",
        status: "SENT",
        sentAt: "2026-08-27T00:50:00Z",
      },
      CONN,
    );
    mockEmailService.send.mockResolvedValue({ id: "msg-1", status: "Succeeded" });
    const service = makeService();

    const result = await service.notify(makeRequest({ recipientUserId: "u1" }));

    // 成功時はACSの操作IDを返すようになった
    // （従来は戻り値を捨てていたため、配信状況との照合ができなかった）。
    expect(result).toEqual({ outcome: "sent", operationId: "msg-1" });
  });
});
