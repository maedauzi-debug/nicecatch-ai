/**
 * PoCパッケージ専用の環境変数読み込み・検証。
 *
 * PoC計画書4節の検証環境（単一チーム・単一チャネル）を前提にした簡易な形。
 * Azure Functions（packages/functions、フェーズ2で実装）は、これとは別に
 * DBのM_TARGET_CHANNELテーブルから複数チームの許可リストを組み立てる
 * ことになる。sharedパッケージのgraphClient／accessScopeは、この違いを
 * 意識しなくてよいインターフェースになっている。
 */
import "dotenv/config";
import type { AllowedChannel, GraphClientCredentials, LogLevel } from "@nicecatch/shared";

export interface PocEnv {
  credentials: GraphClientCredentials;
  pocTeamId: string;
  pocChannelId: string;
  allowlist: AllowedChannel[];
  logLevel: LogLevel;
}

const REQUIRED_KEYS = [
  "AZURE_TENANT_ID",
  "AZURE_CLIENT_ID",
  "AZURE_CLIENT_SECRET",
  "POC_TEAM_ID",
  "POC_CHANNEL_ID",
] as const;

function assertAllRequiredKeysPresent(): void {
  const missing = REQUIRED_KEYS.filter((key) => {
    const value = process.env[key];
    return !value || value.trim() === "";
  });
  if (missing.length > 0) {
    throw new Error(
      `以下の環境変数が設定されていません: ${missing.join(", ")}\n` +
        ".env.example を参考に .env を作成してください。",
    );
  }
}

function readRequired(key: (typeof REQUIRED_KEYS)[number]): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`環境変数 ${key} の読み取りに失敗しました（想定外）。`);
  }
  return value;
}

/**
 * ログレベルだけを取得する。loadEnv()と違い、他の必須環境変数が
 * 未設定でも例外を投げない。ロガー自身が「環境変数不足のエラー」を
 * 報告する役目を持つため、ロガーがこの関数以外（loadEnv等）に依存すると、
 * 報告しようとして再び例外が起きる循環が発生する（実機確認で発見・修正済み）。
 */
export function readLogLevelSafe(): LogLevel {
  const raw = (process.env.LOG_LEVEL ?? "info").toLowerCase();
  const valid: LogLevel[] = ["debug", "info", "warn", "error"];
  return (valid as string[]).includes(raw) ? (raw as LogLevel) : "info";
}

let cached: PocEnv | undefined;

export function loadPocEnv(): PocEnv {
  if (cached) return cached;

  assertAllRequiredKeysPresent();

  const pocTeamId = readRequired("POC_TEAM_ID");
  const pocChannelId = readRequired("POC_CHANNEL_ID");

  cached = {
    credentials: {
      tenantId: readRequired("AZURE_TENANT_ID"),
      clientId: readRequired("AZURE_CLIENT_ID"),
      clientSecret: readRequired("AZURE_CLIENT_SECRET"),
    },
    pocTeamId,
    pocChannelId,
    allowlist: [{ teamId: pocTeamId, channelId: pocChannelId }],
    logLevel: readLogLevelSafe(),
  };
  return cached;
}
