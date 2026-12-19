/**
 * 送信失敗の分類（describeEmailSendError）のテスト。
 *
 * 【SDKの実クラスを使う理由】手作りの「似た形のオブジェクト」だけで検証すると、
 * SDKが実際に投げるエラーのプロパティ構成（name・statusCode・code・errorResponse）が
 * 想定と違っていても気づけない。特に @azure/identity の AuthenticationError は
 * statusCode を持つため、RestError より先に名前で判定しなければ
 * acs_rejected に誤分類される。この順序依存を実クラスで固定する。
 *
 * 【このテストは外部へ接続しない】資格情報クラスはエラーオブジェクトの生成にのみ使い、
 * getToken() もACS呼び出しも行わない。ネットワークアクセスは発生しない。
 */
import { describe, it, expect } from "vitest";
import { RestError } from "@azure/core-rest-pipeline";
import {
  AuthenticationError,
  CredentialUnavailableError,
  AggregateAuthenticationError,
} from "@azure/identity";
import { describeEmailSendError, UnexpectedEmailSendStatusError } from "../src/lib/emailService";

describe("系統1：ACSのHTTP拒否（SDK実クラス RestError）", () => {
  it("RestError(statusCode=401) は acs_rejected として、ステータスとコードを保持する", () => {
    const err = new RestError("Unauthorized", { statusCode: 401, code: "Unauthorized" });

    const info = describeEmailSendError(err);

    expect(info.errorKind).toBe("acs_rejected");
    expect(info.httpStatus).toBe(401);
    expect(info.errorCode).toBe("Unauthorized");
  });

  it("RestError(statusCode=403) も acs_rejected として分類される", () => {
    const err = new RestError("Forbidden", { statusCode: 403, code: "AuthorizationFailed" });

    const info = describeEmailSendError(err);

    expect(info.errorKind).toBe("acs_rejected");
    expect(info.httpStatus).toBe(403);
    expect(info.errorCode).toBe("AuthorizationFailed");
  });

  it("レスポンスヘッダーから x-ms-request-id を取り出す", () => {
    // RestErrorのresponse.headersはHttpHeadersライクなget()を持つ。
    const err = new RestError("Unauthorized", { statusCode: 401, code: "Unauthorized" });
    (err as unknown as { response: unknown }).response = {
      headers: {
        get: (name: string) => (name === "x-ms-request-id" ? "req-abc-123" : undefined),
      },
    };

    expect(describeEmailSendError(err).requestId).toBe("req-abc-123");
  });

  it("ヘッダーが無い場合はrequestIdをundefinedにする（推測しない）", () => {
    const err = new RestError("Unauthorized", { statusCode: 401 });

    expect(describeEmailSendError(err).requestId).toBeUndefined();
  });
});

describe("系統2：認証情報の取得失敗（SDK実クラス @azure/identity）", () => {
  it("CredentialUnavailableError は auth_token_failure として分類される", () => {
    const err = new CredentialUnavailableError("ManagedIdentityCredential is unavailable");

    const info = describeEmailSendError(err);

    expect(info.errorKind).toBe("auth_token_failure");
    expect(info.errorCode).toBe("CredentialUnavailableError");
    expect(info.httpStatus).toBeUndefined();
  });

  it("AuthenticationError は statusCode を持つが acs_rejected ではなく auth_token_failure になる", () => {
    // 【順序依存の固定】AuthenticationError.statusCode は 401 になる（実クラスで確認）。
    // 名前判定をRestError判定より先に置かないと acs_rejected に誤分類される。
    const err = new AuthenticationError(401, {
      error: "invalid_client",
      error_description: "AADSTS7000215",
    });

    expect(err.statusCode).toBe(401); // 前提の明示
    const info = describeEmailSendError(err);

    expect(info.errorKind).toBe("auth_token_failure");
    expect(info.httpStatus).toBe(401);
    // OAuthのエラーコードを使う（error_descriptionの本文は保持しない）。
    expect(info.errorCode).toBe("invalid_client");
  });

  it("AggregateAuthenticationError も auth_token_failure として分類される", () => {
    const err = new AggregateAuthenticationError([
      new CredentialUnavailableError("inner1"),
      new CredentialUnavailableError("inner2"),
    ]);

    expect(describeEmailSendError(err).errorKind).toBe("auth_token_failure");
  });
});

describe("系統3：poller失敗系（@azure/core-lro が投げる形）", () => {
  // 【分類の根拠】@azure/core-lro 2.7.2 は resolveOnUnsuccessful の既定値が false
  // （http/poller.js:15）なので、pollUntilDone() が失敗時に state.error を throw する
  // （poller/poller.js:106-120）。その error は processOperationStatus が作る素のError
  // （statusCodeを持たない）で、message は
  // "The long-running operation has failed. <code>. <message>"（poller/operation.js:58-67）。
  it("status=failed の素のError は send_operation_failed として分類され、コードだけを取り出す", () => {
    const err = new Error(
      "The long-running operation has failed. EmailDroppedAllRecipientsSuppressed. All recipients were suppressed for to@example.com",
    );

    const info = describeEmailSendError(err);

    expect(info.errorKind).toBe("send_operation_failed");
    expect(info.errorCode).toBe("EmailDroppedAllRecipientsSuppressed");
    expect(info.httpStatus).toBeUndefined();
  });

  it("エラーメッセージ本文（宛先メールアドレスを含み得る）を保持しない", () => {
    const err = new Error(
      "The long-running operation has failed. SomeCode. Delivery failed for secret-person@example.com",
    );

    const info = describeEmailSendError(err);

    // 返す値のどこにも、メールアドレスやメッセージ本文が含まれないこと。
    const serialized = JSON.stringify(info);
    expect(serialized).not.toContain("secret-person@example.com");
    expect(serialized).not.toContain("Delivery failed");
    expect(info.errorCode).toBe("SomeCode");
  });

  it('canceled（"Operation was canceled"）は send_operation_failed / Canceled になる', () => {
    const info = describeEmailSendError(new Error("Operation was canceled"));

    expect(info.errorKind).toBe("send_operation_failed");
    expect(info.errorCode).toBe("Canceled");
  });

  it('終端に至らない場合（"Polling completed without succeeding or failing"）も分類される', () => {
    const info = describeEmailSendError(
      new Error("Polling completed without succeeding or failing"),
    );

    expect(info.errorKind).toBe("send_operation_failed");
    expect(info.errorCode).toBe("Indeterminate");
  });
});

describe("系統4：Succeeded以外の終端状態を明示検知した場合", () => {
  it("UnexpectedEmailSendStatusError は unexpected_send_status として分類される", () => {
    const err = new UnexpectedEmailSendStatusError("op-1", "Failed", "EmailDropped");

    const info = describeEmailSendError(err);

    expect(info.errorKind).toBe("unexpected_send_status");
    expect(info.errorCode).toBe("EmailDropped");
  });

  it("エラーコードが無い場合はステータスを代わりに保持する", () => {
    const err = new UnexpectedEmailSendStatusError("op-2", "Canceled");

    expect(describeEmailSendError(err).errorCode).toBe("Canceled");
  });

  it("操作IDとステータスのみを保持し、本文・宛先は持たない", () => {
    const err = new UnexpectedEmailSendStatusError("op-3", "Failed", "Code1");

    expect(err.operationId).toBe("op-3");
    expect(err.sendStatus).toBe("Failed");
    expect(err.message).not.toContain("@");
  });
});

describe("その他", () => {
  it("分類できない例外は unknown になる（推測で埋めない）", () => {
    expect(describeEmailSendError(new Error("何か別のエラー")).errorKind).toBe("unknown");
    expect(describeEmailSendError("文字列").errorKind).toBe("unknown");
    expect(describeEmailSendError(undefined).errorKind).toBe("unknown");
    expect(describeEmailSendError(null).errorKind).toBe("unknown");
  });

  it("返す情報にアクセストークン・Client Secretらしき値が混入しない", () => {
    // 例外にトークンらしき値が入っていても、返す情報へは持ち出さない。
    const err = new RestError("Unauthorized", { statusCode: 401, code: "Unauthorized" });
    (err as unknown as { request: unknown }).request = {
      headers: { authorization: "Bearer eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.payload.sig" },
    };

    const serialized = JSON.stringify(describeEmailSendError(err));

    expect(serialized).not.toContain("Bearer");
    expect(serialized).not.toContain("eyJ");
  });
});
