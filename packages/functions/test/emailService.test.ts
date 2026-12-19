import { describe, it, expect, vi, beforeEach } from "vitest";

const mockBeginSend = vi.fn();

vi.mock("@azure/communication-email", () => {
  return {
    EmailClient: vi.fn().mockImplementation(function (
      this: { beginSend: typeof mockBeginSend },
      _endpointOrConnectionString: string,
      _credential?: unknown,
    ) {
      this.beginSend = mockBeginSend;
    }),
  };
});

const mockDefaultAzureCredential = vi.fn();
const mockManagedIdentityCredential = vi.fn();
vi.mock("@azure/identity", () => {
  return {
    // DefaultAzureCredentialのモックも残す。
    // 「使われていないこと」を検証するために必要（削除すると検証できなくなる）。
    DefaultAzureCredential: vi.fn().mockImplementation(function (this: object) {
      mockDefaultAzureCredential();
    }),
    ManagedIdentityCredential: vi.fn().mockImplementation(function (this: object) {
      mockManagedIdentityCredential();
    }),
  };
});

import { EmailService, loadEmailServiceConfigFromEnv } from "../src/lib/emailService";
import { EmailClient } from "@azure/communication-email";
import { DefaultAzureCredential, ManagedIdentityCredential } from "@azure/identity";

function makePoller(result: { id: string; status: string }) {
  return { pollUntilDone: vi.fn(async () => result) };
}

describe("EmailService（Phase 3）", () => {
  beforeEach(() => {
    mockBeginSend.mockReset();
    mockDefaultAzureCredential.mockReset();
    mockManagedIdentityCredential.mockReset();
    vi.mocked(EmailClient).mockClear();
    vi.mocked(DefaultAzureCredential).mockClear();
    vi.mocked(ManagedIdentityCredential).mockClear();
  });

  it("1. 正常なメール送信要求でACS Clientが正しく呼び出される", async () => {
    mockBeginSend.mockResolvedValue(makePoller({ id: "msg-1", status: "Succeeded" }));
    const service = new EmailService({
      endpoint: "https://example.communication.azure.com",
      senderAddress: "noreply@example.com",
    });

    await service.send({
      recipient: "user@example.com",
      subject: "テスト件名",
      plainTextBody: "本文",
      htmlBody: "<p>本文</p>",
    });

    expect(mockBeginSend).toHaveBeenCalledTimes(1);
  });

  it("2. recipient / subject / bodyが正しくSDKへ渡る", async () => {
    mockBeginSend.mockResolvedValue(makePoller({ id: "msg-1", status: "Succeeded" }));
    const service = new EmailService({
      endpoint: "https://example.communication.azure.com",
      senderAddress: "noreply@example.com",
    });

    await service.send({
      recipient: "target@example.com",
      subject: "件名テスト",
      plainTextBody: "プレーン本文",
      htmlBody: "<p>HTML本文</p>",
    });

    const sentMessage = mockBeginSend.mock.calls[0]?.[0];
    expect(sentMessage.recipients.to).toEqual([{ address: "target@example.com" }]);
    expect(sentMessage.content.subject).toBe("件名テスト");
    expect(sentMessage.senderAddress).toBe("noreply@example.com");
  });

  it("3. HTML bodyとplain text bodyが正しく渡る", async () => {
    mockBeginSend.mockResolvedValue(makePoller({ id: "msg-1", status: "Succeeded" }));
    const service = new EmailService({
      endpoint: "https://example.communication.azure.com",
      senderAddress: "noreply@example.com",
    });

    await service.send({
      recipient: "user@example.com",
      subject: "件名",
      plainTextBody: "プレーンテキスト版",
      htmlBody: "<p>HTML版</p>",
    });

    const sentMessage = mockBeginSend.mock.calls[0]?.[0];
    expect(sentMessage.content.plainText).toBe("プレーンテキスト版");
    expect(sentMessage.content.html).toBe("<p>HTML版</p>");
  });

  it("4. ACS beginSend成功時に成功結果を返す", async () => {
    mockBeginSend.mockResolvedValue(makePoller({ id: "msg-abc", status: "Succeeded" }));
    const service = new EmailService({
      endpoint: "https://example.communication.azure.com",
      senderAddress: "noreply@example.com",
    });

    const result = await service.send({
      recipient: "user@example.com",
      subject: "件名",
      plainTextBody: "本文",
      htmlBody: "<p>本文</p>",
    });

    expect(result).toEqual({ id: "msg-abc", status: "Succeeded" });
  });

  it("5. ACS SDKが例外を返した場合、EmailServiceがエラーを握りつぶさず返す", async () => {
    mockBeginSend.mockRejectedValue(new Error("ACS送信エラー"));
    const service = new EmailService({
      endpoint: "https://example.communication.azure.com",
      senderAddress: "noreply@example.com",
    });

    await expect(
      service.send({
        recipient: "user@example.com",
        subject: "件名",
        plainTextBody: "本文",
        htmlBody: "<p>本文</p>",
      }),
    ).rejects.toThrow("ACS送信エラー");
  });

  it("6-a. ACS_ENDPOINTが存在しない場合、明確なエラーになる", () => {
    expect(() =>
      loadEmailServiceConfigFromEnv({ ACS_EMAIL_SENDER: "noreply@example.com" }),
    ).toThrow("ACS_ENDPOINT");
  });

  it("6-b. ACS_EMAIL_SENDERが存在しない場合、明確なエラーになる", () => {
    expect(() =>
      loadEmailServiceConfigFromEnv({ ACS_ENDPOINT: "https://example.communication.azure.com" }),
    ).toThrow("ACS_EMAIL_SENDER");
  });

  it("6-c. 両方存在する場合、正しくconfigを組み立てる", () => {
    const config = loadEmailServiceConfigFromEnv({
      ACS_ENDPOINT: "https://example.communication.azure.com",
      ACS_EMAIL_SENDER: "noreply@example.com",
    });

    expect(config).toEqual({
      endpoint: "https://example.communication.azure.com",
      senderAddress: "noreply@example.com",
    });
  });

  it("7. 既定の資格情報はManagedIdentityCredentialである（Client Secret等を使わない）", () => {
    // 従来はDefaultAzureCredentialを期待していたが、
    // それは環境変数が揃っているとEnvironmentCredential（Graph用SP）を選んでしまい、
    // ACSから401が返っていた。Managed Identityのみを明示的に
    // 使う実装へ変更したため、期待値を更新する。
    new EmailService({
      endpoint: "https://example.communication.azure.com",
      senderAddress: "noreply@example.com",
    });

    expect(mockManagedIdentityCredential).toHaveBeenCalledTimes(1);
    // 他の資格情報へフォールバックしないこと（DefaultAzureCredentialは使わない）。
    expect(mockDefaultAzureCredential).not.toHaveBeenCalled();
    expect(vi.mocked(EmailClient)).toHaveBeenCalledWith(
      "https://example.communication.azure.com",
      expect.any(Object),
    );
  });

  it("8. ManagedIdentityCredentialは引数なしで生成される（UserAssignedのclientIdを渡さない）", () => {
    // Function AppのMIはSystem Assignedのみで、UserAssignedは存在しない
    // （2026-10-09に実測確認）。clientIdを渡すと誤った主体を指す。
    new EmailService({
      endpoint: "https://example.communication.azure.com",
      senderAddress: "noreply@example.com",
    });

    expect(vi.mocked(ManagedIdentityCredential)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(ManagedIdentityCredential).mock.calls[0]).toEqual([]);
  });

  it("9. 資格情報の注入経路が維持されている（第2引数で差し替えできる）", () => {
    // ローカル実行・テストで差し替えるための経路。既定値を変えても失われていないこと。
    const injected = { getToken: vi.fn() };

    new EmailService(
      {
        endpoint: "https://example.communication.azure.com",
        senderAddress: "noreply@example.com",
      },
      injected,
    );

    // 注入した場合、既定のManagedIdentityCredentialは生成されない。
    expect(mockManagedIdentityCredential).not.toHaveBeenCalled();
    expect(vi.mocked(EmailClient)).toHaveBeenCalledWith(
      "https://example.communication.azure.com",
      injected,
    );
  });

  it("10. status が Succeeded のときだけ成功として返る", async () => {
    mockBeginSend.mockResolvedValue(makePoller({ id: "op-ok", status: "Succeeded" }));
    const service = new EmailService({
      endpoint: "https://example.communication.azure.com",
      senderAddress: "noreply@example.com",
    });

    await expect(
      service.send({
        recipient: "to@example.com",
        subject: "件名",
        plainTextBody: "本文",
        htmlBody: "<p>本文</p>",
      }),
    ).resolves.toEqual({ id: "op-ok", status: "Succeeded" });
  });

  for (const status of ["Failed", "Canceled", "Running", "NotStarted"]) {
    it(`11. status が ${status} のときは成功扱いにせず例外を投げる`, async () => {
      // 通常は pollUntilDone() が例外を投げるため到達しないが、SDKの
      // resolveOnUnsuccessful の既定値が将来変わっても失敗を成功として
      // 記録しないための明示的な不変条件。
      mockBeginSend.mockResolvedValue(makePoller({ id: "op-ng", status }));
      const service = new EmailService({
        endpoint: "https://example.communication.azure.com",
        senderAddress: "noreply@example.com",
      });

      await expect(
        service.send({
          recipient: "to@example.com",
          subject: "件名",
          plainTextBody: "本文",
          htmlBody: "<p>本文</p>",
        }),
      ).rejects.toThrow(/status=/);
    });
  }
});
