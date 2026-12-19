/**
 * Microsoft Graph APIクライアントの生成。
 *
 * アプリケーション権限（クライアントクレデンシャルフロー）で認証する。
 * 対応：要件定義書 8.1節（認証方式）、基本設計書 6.1節・9.1節
 *
 * 必要なAPI権限（Entra ID側でアプリに管理者同意が必要）：
 *   - ChannelMessage.Read.All
 *   - Team.ReadBasic.All
 *   - Channel.ReadBasic.All
 *   - User.Read.All
 * 対応：要件定義書 8.2節
 *
 * 【モノレポ化に伴う変更】認証情報を関数の引数として受け取る形に変更した。
 * 以前はPoC専用のconfig/env.tsを直接呼んでいたが、Azure Functionsは
 * アプリ設定（App Settings）、Web UIはまた別の設定源から認証情報を得るため、
 * sharedパッケージが特定の設定読み込み方式に縛られないようにしている。
 */
import "isomorphic-fetch";
import { ClientSecretCredential } from "@azure/identity";
import { Client } from "@microsoft/microsoft-graph-client";
import { TokenCredentialAuthenticationProvider } from "@microsoft/microsoft-graph-client/lib/src/authentication/azureTokenCredentials/TokenCredentialAuthenticationProvider";
import { logger } from "./logger";
import { sleep, calculateBackoffMs } from "./asyncUtil";

const GRAPH_SCOPES = ["https://graph.microsoft.com/.default"];

export interface GraphClientCredentials {
  tenantId: string;
  clientId: string;
  clientSecret: string;
}

let cachedClient: Client | undefined;
let cachedCredentialKey: string | undefined;

/**
 * 認証済みのGraph APIクライアントを返す。
 * 同一の認証情報での呼び出しはキャッシュを再利用する
 * （TokenCredentialAuthenticationProviderが内部でトークンの有効期限管理を行うため）。
 */
export function getGraphClient(credentials: GraphClientCredentials): Client {
  const key = `${credentials.tenantId}:${credentials.clientId}`;
  if (cachedClient && cachedCredentialKey === key) return cachedClient;

  const credential = new ClientSecretCredential(
    credentials.tenantId,
    credentials.clientId,
    credentials.clientSecret,
  );

  const authProvider = new TokenCredentialAuthenticationProvider(credential, {
    scopes: GRAPH_SCOPES,
  });

  cachedClient = Client.initWithMiddleware({ authProvider });
  cachedCredentialKey = key;
  logger.debug("Graph APIクライアントを初期化しました");
  return cachedClient;
}

/**
 * Graph APIのスロットリング（429）に対する簡易リトライラッパー。
 * 対応：要件定義書 FR-105、基本設計書 4.2節（JOB-01仕様）
 *
 * Microsoft Graph公式ドキュメントの制限（チャネルメッセージ取得は
 * 1アプリ・1テナントあたり毎秒1リクエスト）を踏まえ、429応答時は
 * Retry-Afterヘッダに従い待機したうえで再試行する。ヘッダがない場合は
 * 指数バックオフ（1秒→2秒→4秒）にフォールバックする。
 *
 * @param fn - 実行するGraph API呼び出し（例: () => client.api('/...').get()）
 * @param maxRetries - 最大リトライ回数（既定5回。基本設計書4.2節に合わせる）
 */
export async function withThrottleRetry<T>(fn: () => Promise<T>, maxRetries = 5): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err: unknown) {
      const statusCode = extractStatusCode(err);
      const isThrottled = statusCode === 429;
      const isServerError = statusCode !== undefined && statusCode >= 500;

      if ((isThrottled || isServerError) && attempt < maxRetries) {
        const retryAfterSeconds = extractRetryAfterSeconds(err);
        const waitMs = calculateBackoffMs(attempt, retryAfterSeconds);
        logger.warn("Graph APIがスロットリングまたはエラーを返したためリトライします", {
          attempt: attempt + 1,
          maxRetries,
          statusCode,
          waitMs,
        });
        await sleep(waitMs);
        attempt += 1;
        continue;
      }
      throw err;
    }
  }
}

function extractStatusCode(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "statusCode" in err) {
    const value = (err as { statusCode?: unknown }).statusCode;
    return typeof value === "number" ? value : undefined;
  }
  return undefined;
}

function extractRetryAfterSeconds(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "responseHeaders" in err) {
    const headers = (err as { responseHeaders?: Record<string, string> }).responseHeaders;
    const raw = headers?.["retry-after"];
    const parsed = raw ? Number(raw) : undefined;
    return parsed && !Number.isNaN(parsed) ? parsed : undefined;
  }
  return undefined;
}
