/**
 * betterAuthMssql.tsのテスト。
 *
 * 確認範囲：
 * - AZURE_SQL_SERVER・AZURE_SQL_DATABASEが未設定（ローカル開発を想定）の場合、
 *   undefinedを返す（Better Auth側の既存インメモリフォールバックに委ねる）
 * - 両方設定されている場合、MssqlDialectのインスタンスを返す
 *
 * 実際のAzure SQLへの接続確立・Managed Identityトークン取得は、このテストの
 * 対象外（Azure実機でのみ検証可能）。
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { MssqlDialect } from "kysely";

const ORIGINAL_ENV = { ...process.env };

describe("createBetterAuthMssqlDialect", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("AZURE_SQL_SERVER・AZURE_SQL_DATABASEが両方未設定の場合、undefinedを返す", async () => {
    delete process.env.AZURE_SQL_SERVER;
    delete process.env.AZURE_SQL_DATABASE;
    const { createBetterAuthMssqlDialect } = await import("../lib/betterAuthMssql");

    const dialect = createBetterAuthMssqlDialect();

    expect(dialect).toBeUndefined();
  });

  it("AZURE_SQL_SERVERのみ設定されている場合、undefinedを返す", async () => {
    process.env.AZURE_SQL_SERVER = "sql-nicecatch-dev.database.windows.net";
    delete process.env.AZURE_SQL_DATABASE;
    const { createBetterAuthMssqlDialect } = await import("../lib/betterAuthMssql");

    const dialect = createBetterAuthMssqlDialect();

    expect(dialect).toBeUndefined();
  });

  it("両方設定されている場合、MssqlDialectのインスタンスを返す", async () => {
    process.env.AZURE_SQL_SERVER = "sql-nicecatch-dev.database.windows.net";
    process.env.AZURE_SQL_DATABASE = "nicecatchdb";
    const { createBetterAuthMssqlDialect } = await import("../lib/betterAuthMssql");

    const dialect = createBetterAuthMssqlDialect();

    expect(dialect).toBeInstanceOf(MssqlDialect);
  });
});
