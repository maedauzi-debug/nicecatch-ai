/**
 * ACS Email送信サービス。
 *
 * 【責務】ACS Email Clientの生成・メール送信要求の受付・ACS送信結果の取得・
 * 送信失敗時の例外伝播、のみを担当する。JOB固有のロジック（対象者決定・
 * failedItems記録・通知履歴記録等）は一切含まない。
 *
 * 【認証方式（人間判断により確定）】Microsoft Entra ID + Managed Identity。
 * Client Secret・Connection String・API Keyは一切使用しない。本番環境では
 * Function Appの既存System Assigned Managed Identityが、ACS Communication Serviceに
 * 対して"Communication and Email Service Owner"ロールを持つ前提とする
 *。
 *
 * 【重要：発見・修正】当初はDefaultAzureCredentialを使って
 * いたが、これは環境変数 AZURE_CLIENT_ID・AZURE_CLIENT_SECRET・AZURE_TENANT_ID が
 * 揃っていると最初にEnvironmentCredentialを試みる（Azure SDK標準のフォールバック
 * 順序）。NiceCatchではこの3つはGraph API用のOAuthクライアント情報であり、
 * Managed Identity用ではない。そのためACS送信時にGraph用Service Principalの
 * トークンが使われ、ACSから401が返っていた（2026-10-08T16:40ZのJOB-04実行ログで、
 * EnvironmentCredentialの選択とACSの401応答を実測）。これはazureSqlConnection.ts
 *・web/lib/db.tsで発見・修正したのと全く同じ根本原因である。
 * DefaultAzureCredentialではなく、Managed Identity認証のみを明示的に使う
 * ManagedIdentityCredentialを既定とする。Managed Identityが利用できない環境では、
 * 他の資格情報へフォールバックせずにエラーになる（意図した挙動。誤った主体で
 * 送信してしまう事故を防ぐ）。
 *
 * 【beginSendの扱い】ACS Email SDKのbeginSendは非同期操作（ポーラー）を返す。
 * 「API受付成功＝メール到達成功」ではないため、pollUntilDone()により実際の
 * 送信結果（EmailSendResponse.status）を取得し、Succeededであることを確認してから
 * 呼び出し元へ返す。
 *
 * 【今回のスコープ外】JOB-04/06との接続、NotificationService、通知履歴、
 * ACS Azureリソース構築（Phase 4以降）。
 */
import { ManagedIdentityCredential } from "@azure/identity";
import type { TokenCredential } from "@azure/core-auth";
import { EmailClient, type EmailMessage } from "@azure/communication-email";

/**
 * ACSのEmailSendStatusのうち、送信処理が成功した終端状態を表す値。
 * SDKの KnownEmailSendStatus.Succeeded と同じ文字列。enumをimportせず文字列定数に
 * するのは、SDKのexport面の変更に影響されないようにするため。取り得る値は
 * NotStarted / Running / Succeeded / Failed / Canceled の5種
 * （@azure/communication-email 1.1.0 の models/index.d.ts を2026-10-09に確認）。
 */
const SUCCEEDED_STATUS = "Succeeded";

/**
 * 送信失敗の種別。通知履歴の reason（invalid_email / email_service_error /
 * history_write_error の3値）とDBスキーマは変更せず、原因追跡のための区分として
 * これを併用する。
 *
 * 【分類の根拠（2026-10-09にSDKのソースと実クラスで確認）】
 *   auth_token_failure     … @azure/identity が投げるエラー。name は
 *                            CredentialUnavailableError / AuthenticationError /
 *                            AggregateAuthenticationError / AuthenticationRequiredError。
 *                            AuthenticationError は statusCode を持つ（401等）ため、
 *                            RestErrorより先に名前で判定する必要がある。
 *   acs_rejected           … @azure/core-rest-pipeline の RestError（name="RestError"、
 *                            statusCode と code を持つ）。ACSがHTTPで拒否した場合。
 *                            2026-10-08の401はこの区分。
 *   send_operation_failed  … ACSは要求を受理したが、非同期操作が成功しなかった場合。
 *                            @azure/core-lro 2.7.2 は resolveOnUnsuccessful の既定値が
 *                            false（http/poller.js:15）のため、pollUntilDone() が
 *                            status="failed" で state.error を throw する
 *                            （poller/poller.js:106-120）。その error は
 *                            processOperationStatus が作る素のError（statusCodeを持たない）で、
 *                            message は "The long-running operation has failed. <code>. <message>"
 *                            （poller/operation.js:58-67）。canceled は
 *                            "Operation was canceled"（poller.js:63）、終端に至らない場合は
 *                            "Polling completed without succeeding or failing"（poller.js:119）。
 *   unexpected_send_status … 上記の throw をすり抜けて Succeeded 以外が返った場合に、
 *                            本モジュールが明示的に投げる区分（下記 send() の検査）。
 *   unknown                … いずれにも当てはまらない例外。
 */
export type EmailSendErrorKind =
  | "auth_token_failure"
  | "acs_rejected"
  | "send_operation_failed"
  | "unexpected_send_status"
  | "unknown";

/**
 * ログ・呼び出し元へ渡す、原因追跡用の最小限の情報。
 *
 * 【含めないもの】例外オブジェクト全体、リクエスト/レスポンスのヘッダ一式、
 * レスポンス本文、宛先メールアドレス、メール本文、アクセストークン、Client Secret。
 * 特にACSのエラーメッセージ本文は宛先メールアドレスを含み得るため、errorCode
 * （コードのみ）を取り出し、message本文は保持しない。
 */
export interface EmailSendErrorInfo {
  errorKind: EmailSendErrorKind;
  /** HTTPステータス（RestError・AuthenticationErrorのみ。無い場合はundefined） */
  httpStatus?: number;
  /** エラーコードのみ（メッセージ本文は保持しない） */
  errorCode?: string;
  /** 相関用のリクエストID（x-ms-request-id / ms-cv 等）。取得できなければundefined */
  requestId?: string;
}

/** @azure/identity が投げるエラーのname（2026-10-09に実クラスで確認） */
const IDENTITY_ERROR_NAMES = new Set([
  "CredentialUnavailableError",
  "AuthenticationError",
  "AggregateAuthenticationError",
  "AuthenticationRequiredError",
]);

/** pollUntilDoneがcanceled時に投げるメッセージ（@azure/core-lro poller.js:63） */
const CANCELED_MESSAGE = "Operation was canceled";
/** pollUntilDoneが終端に至らなかった場合のメッセージ（同 poller.js:119） */
const INDETERMINATE_MESSAGE = "Polling completed without succeeding or failing";
/** status="failed" 時のメッセージの接頭辞（同 operation.js:66） */
const LRO_FAILED_PREFIX = "The long-running operation has failed";

/** "The long-running operation has failed. <code>. <message>" からコードだけを取り出す */
const LRO_FAILED_CODE_PATTERN = /^The long-running operation has failed\. ([^.]+)\./;

/**
 * Succeeded以外の終端状態を検知したときに投げるエラー。
 * ACSの操作IDとステータス・エラーコードのみを保持する（メール本文・宛先は保持しない）。
 */
export class UnexpectedEmailSendStatusError extends Error {
  readonly operationId: string;
  readonly sendStatus: string;
  readonly errorCode?: string;

  constructor(operationId: string, sendStatus: string, errorCode?: string) {
    super(`ACSのメール送信が成功しませんでした（status=${sendStatus}）`);
    this.name = "UnexpectedEmailSendStatusError";
    this.operationId = operationId;
    this.sendStatus = sendStatus;
    this.errorCode = errorCode;
  }
}

/** ヘッダーから相関IDを取り出す。取得できない場合はundefined（推測しない） */
function extractRequestId(err: unknown): string | undefined {
  const headers = (
    err as { response?: { headers?: { get?: (name: string) => string | undefined } } }
  )?.response?.headers;
  if (!headers || typeof headers.get !== "function") return undefined;
  for (const name of ["x-ms-request-id", "ms-cv", "x-ms-client-request-id"]) {
    const value = headers.get(name);
    if (value) return value;
  }
  return undefined;
}

/**
 * 送信時の例外を、原因追跡に使える最小限の情報へ変換する。
 * メッセージ本文は返さない（宛先メールアドレスを含み得るため）。
 */
export function describeEmailSendError(err: unknown): EmailSendErrorInfo {
  const name = (err as { name?: unknown })?.name;
  const statusCode = (err as { statusCode?: unknown })?.statusCode;
  const code = (err as { code?: unknown })?.code;
  const rawMessage = (err as { message?: unknown })?.message;
  const message = typeof rawMessage === "string" ? rawMessage : "";

  // 【順序が重要】AuthenticationError は statusCode を持つため、
  // RestError（statusCodeで判定）より先に名前で判定する。
  if (typeof name === "string" && IDENTITY_ERROR_NAMES.has(name)) {
    const oauthCode = (err as { errorResponse?: { error?: unknown } })?.errorResponse?.error;
    return {
      errorKind: "auth_token_failure",
      httpStatus: typeof statusCode === "number" ? statusCode : undefined,
      errorCode: typeof oauthCode === "string" ? oauthCode : name,
      requestId: extractRequestId(err),
    };
  }

  if (err instanceof UnexpectedEmailSendStatusError) {
    return {
      errorKind: "unexpected_send_status",
      errorCode: err.errorCode ?? err.sendStatus,
    };
  }

  if (name === "RestError" || typeof statusCode === "number") {
    return {
      errorKind: "acs_rejected",
      httpStatus: typeof statusCode === "number" ? statusCode : undefined,
      errorCode: typeof code === "string" ? code : undefined,
      requestId: extractRequestId(err),
    };
  }

  if (
    message.startsWith(LRO_FAILED_PREFIX) ||
    message === CANCELED_MESSAGE ||
    message === INDETERMINATE_MESSAGE
  ) {
    const matched = LRO_FAILED_CODE_PATTERN.exec(message);
    let errorCode: string | undefined;
    if (matched) errorCode = matched[1];
    else if (message === CANCELED_MESSAGE) errorCode = "Canceled";
    else if (message === INDETERMINATE_MESSAGE) errorCode = "Indeterminate";
    return { errorKind: "send_operation_failed", errorCode };
  }

  return { errorKind: "unknown" };
}

export interface SendEmailParams {
  recipient: string;
  subject: string;
  plainTextBody: string;
  htmlBody: string;
}

export interface SendEmailResult {
  id: string;
  status: string;
}

export interface EmailServiceConfig {
  /** ACS Communication ServiceのEndpoint（例：ACS_ENDPOINT環境変数） */
  endpoint: string;
  /** 検証済み送信元アドレス（例：ACS_EMAIL_SENDER環境変数） */
  senderAddress: string;
}

/**
 * 環境変数からEmailServiceConfigを組み立てる。
 * 必要な環境変数が存在しない場合は、明確なエラーを投げる（呼び出し側で
 * 握りつぶさない設計。「設定不足→明確なエラー」の要求に対応）。
 *
 * 環境変数名（ACS_ENDPOINT・ACS_EMAIL_SENDER）は、既存プロジェクトに同名・
 * 類似の環境変数が存在しないことを確認したうえで新規に定めた（技術提案）。
 */
export function loadEmailServiceConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): EmailServiceConfig {
  const endpoint = env.ACS_ENDPOINT;
  const senderAddress = env.ACS_EMAIL_SENDER;

  if (!endpoint) {
    throw new Error("環境変数 ACS_ENDPOINT が設定されていません");
  }
  if (!senderAddress) {
    throw new Error("環境変数 ACS_EMAIL_SENDER が設定されていません");
  }

  return { endpoint, senderAddress };
}

export class EmailService {
  private readonly client: EmailClient;
  private readonly senderAddress: string;

  /**
   * 【資格情報の注入経路】第2引数は維持する（テスト・ローカル実行での差し替え用）。
   * 型を TokenCredential に広げたため、既存の呼び出し（第2引数を渡さない2箇所：
   * JOB-04・JOB-06のトリガー）はそのまま動き、任意のTokenCredentialも注入できる。
   * EmailClientのコンストラクタは (endpoint, TokenCredential) を受け付ける
   * （@azure/communication-email 1.1.0 emailClient.d.ts で確認）。
   */
  constructor(
    config: EmailServiceConfig,
    credential: TokenCredential = new ManagedIdentityCredential(),
  ) {
    this.client = new EmailClient(config.endpoint, credential);
    this.senderAddress = config.senderAddress;
  }

  /**
   * メールを送信する。ACS SDKが例外を投げた場合、握りつぶさずそのまま
   * 呼び出し元へ伝播する。
   * 対象者ごとのfailedItems記録等はJOB側の責務であり、ここでは行わない。
   */
  async send(params: SendEmailParams): Promise<SendEmailResult> {
    const message: EmailMessage = {
      senderAddress: this.senderAddress,
      content: {
        subject: params.subject,
        plainText: params.plainTextBody,
        html: params.htmlBody,
      },
      recipients: {
        to: [{ address: params.recipient }],
      },
    };

    const poller = await this.client.beginSend(message);
    // API受付成功（beginSendのPromise解決）＝メール到達成功ではないため、
    // pollUntilDoneで実際の送信結果（成功/失敗ステータス）を取得する。
    const result = await poller.pollUntilDone();

    // Succeeded以外を成功扱いにしない。
    // @azure/core-lro 2.7.2 は resolveOnUnsuccessful の既定値がfalseのため、
    // failed/canceled/終端に至らない場合は pollUntilDone() が例外を投げる
    // （＝通常ここへは到達しない）。この検査は、SDKの既定値が将来変わっても
    // 失敗を成功として記録しないための明示的な不変条件である。
    if (result.status !== SUCCEEDED_STATUS) {
      throw new UnexpectedEmailSendStatusError(result.id, result.status, result.error?.code);
    }

    // 【idの意味】ACSの操作ID。秘密情報ではなく、配信状況との照合に使える。
    // 【statusの意味】"Succeeded"はACSが送信処理を受理・完了したことを示し、
    // 受信者のメールボックスへの到達を保証しない。
    return { id: result.id, status: result.status };
  }
}
