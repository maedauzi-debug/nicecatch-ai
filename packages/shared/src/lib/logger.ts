/**
 * 最小限の構造化ロガー。
 *
 * 【モノレポ化に伴う変更】以前はPoC専用のconfig/env.tsからログレベルを
 * 読み取っていたが、それではAzure Functions・Web UIから使う際に
 * PoCの環境変数（POC_TEAM_ID等）が必須になってしまう。ログレベルは
 * setLogLevel()で明示的に設定する方式に変更し、shared配下のモジュールが
 * 特定の実行環境（PoCのCLI、Functions、Web）の設定形式に依存しないようにした。
 *
 * 各パッケージ（poc/functions/web）は、自分のブートストラップ処理の中で
 * 一度だけ setLogLevel() を呼び出せばよい。呼ばない場合は既定で "info"。
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

let currentLevel: LogLevel = "info";

/** ログレベルを設定する。各パッケージの起動処理で一度だけ呼び出す。 */
export function setLogLevel(level: LogLevel): void {
  currentLevel = level;
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_ORDER[level] >= LEVEL_ORDER[currentLevel];
}

function format(level: LogLevel, message: string, meta?: Record<string, unknown>): string {
  const timestamp = new Date().toISOString();
  const metaStr = meta ? " " + JSON.stringify(meta) : "";
  return `[${timestamp}] [${level.toUpperCase()}] ${message}${metaStr}`;
}

export const logger = {
  debug(message: string, meta?: Record<string, unknown>): void {
    if (shouldLog("debug")) console.debug(format("debug", message, meta));
  },
  info(message: string, meta?: Record<string, unknown>): void {
    if (shouldLog("info")) console.info(format("info", message, meta));
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    if (shouldLog("warn")) console.warn(format("warn", message, meta));
  },
  error(message: string, meta?: Record<string, unknown>): void {
    if (shouldLog("error")) console.error(format("error", message, meta));
  },
};
