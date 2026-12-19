/**
 * lib/db.ts（Web共通のAzure SQL接続基盤）のテスト。
 *
 * 確認範囲：
 * - 環境変数（AZURE_SQL_SERVER・AZURE_SQL_DATABASE）の読み取り
 * - 接続生成関数が、接続を作るたびにトークンを取得し直すこと（トークンのライフサイクル）
 * - Tedious接続の設定（アクセストークン認証・TLS検証あり）
 * - 業務用Kyselyインスタンスがプロセス内で1つに保たれること、Better Auth用とは別であること
 *
 * 実際のAzure SQLへの接続確立・Managed Identityトークン取得は対象外（Azure実機でのみ検証可能）。
 * Tediousの`new Connection()`は接続を開始しない（connect()呼び出しまで通信しない）ため、
 * 接続設定の確認に実DBは使わない。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Kysely, MssqlDialect } from "kysely";
import {
  readAzureSqlConfigFromEnv,
  createAzureSqlConnectionFactory,
  createAzureSqlMssqlDialect,
  getWebDb,
  destroyWebDbForTesting,
} from "../lib/db";
import { createBetterAuthMssqlDialect } from "../lib/betterAuthMssql";

const ORIGINAL_ENV = { ...process.env };
const CONFIG = { server: "sql-nicecatch-dev.database.windows.net", database: "nicecatchdb" };

function setSqlEnv() {
  process.env.AZURE_SQL_SERVER = CONFIG.server;
  process.env.AZURE_SQL_DATABASE = CONFIG.database;
}

describe("lib/db（Web共通のAzure SQL接続基盤）", () => {
  beforeEach(async () => {
    process.env = { ...ORIGINAL_ENV };
    await destroyWebDbForTesting();
  });

  afterEach(async () => {
    await destroyWebDbForTesting();
    process.env = { ...ORIGINAL_ENV };
  });

  describe("readAzureSqlConfigFromEnv", () => {
    it("両方未設定の場合、undefinedを返す", () => {
      delete process.env.AZURE_SQL_SERVER;
      delete process.env.AZURE_SQL_DATABASE;
      expect(readAzureSqlConfigFromEnv()).toBeUndefined();
    });

    it("片方だけ設定されている場合、undefinedを返す", () => {
      process.env.AZURE_SQL_SERVER = CONFIG.server;
      delete process.env.AZURE_SQL_DATABASE;
      expect(readAzureSqlConfigFromEnv()).toBeUndefined();
    });

    it("両方設定されている場合、接続先を返す", () => {
      setSqlEnv();
      expect(readAzureSqlConfigFromEnv()).toEqual(CONFIG);
    });
  });

  describe("createAzureSqlConnectionFactory", () => {
    it("接続を作るたびにトークンを取得し直し、その接続にだけ使う", async () => {
      let n = 0;
      const tokenSource = {
        getToken: vi.fn(async () => ({ token: `token-${++n}` })),
      };
      const factory = createAzureSqlConnectionFactory(CONFIG, tokenSource);

      const first = await factory();
      const second = await factory();

      expect(tokenSource.getToken).toHaveBeenCalledTimes(2);
      expect(tokenSource.getToken).toHaveBeenCalledWith("https://database.windows.net/.default");
      expect(first.config.authentication.type).toBe("azure-active-directory-access-token");
      expect(first.config.authentication.options).toMatchObject({ token: "token-1" });
      expect(second.config.authentication.options).toMatchObject({ token: "token-2" });
    });

    it("接続先・TLS設定（encrypt、証明書検証あり）が設定される", async () => {
      const factory = createAzureSqlConnectionFactory(CONFIG, {
        getToken: async () => ({ token: "t" }),
      });

      const connection = await factory();

      expect(connection.config.server).toBe(CONFIG.server);
      expect(connection.config.options.database).toBe(CONFIG.database);
      expect(connection.config.options.port).toBe(1433);
      expect(connection.config.options.encrypt).toBe(true);
      expect(connection.config.options.trustServerCertificate).toBe(false);
    });

    it("トークンが取得できない場合、接続を作らずエラーにする", async () => {
      const factory = createAzureSqlConnectionFactory(CONFIG, { getToken: async () => null });

      await expect(factory()).rejects.toThrow("Managed Identityからのアクセストークン取得に失敗");
    });
  });

  describe("createAzureSqlMssqlDialect", () => {
    it("環境変数が未設定の場合、undefinedを返す", () => {
      delete process.env.AZURE_SQL_SERVER;
      delete process.env.AZURE_SQL_DATABASE;
      expect(
        createAzureSqlMssqlDialect({ getToken: async () => ({ token: "t" }) }),
      ).toBeUndefined();
    });

    it("環境変数が設定されている場合、呼ぶたびに新しいMssqlDialectを返す", () => {
      setSqlEnv();
      const tokenSource = { getToken: async () => ({ token: "t" }) };

      const a = createAzureSqlMssqlDialect(tokenSource);
      const b = createAzureSqlMssqlDialect(tokenSource);

      expect(a).toBeInstanceOf(MssqlDialect);
      expect(b).toBeInstanceOf(MssqlDialect);
      expect(a).not.toBe(b);
    });
  });

  describe("getWebDb（業務Repository用）", () => {
    it("環境変数が未設定の場合、undefinedを返す（呼び出し側の既存フォールバックに委ねる）", () => {
      delete process.env.AZURE_SQL_SERVER;
      delete process.env.AZURE_SQL_DATABASE;
      expect(getWebDb()).toBeUndefined();
    });

    it("環境変数が設定されている場合、プロセス内で同じKyselyインスタンスを返す", () => {
      setSqlEnv();

      const first = getWebDb();
      const second = getWebDb();

      expect(first).toBeInstanceOf(Kysely);
      expect(second).toBe(first);
    });

    it("destroyWebDbForTesting後は、新しいインスタンスが生成される", async () => {
      setSqlEnv();
      const first = getWebDb();

      await destroyWebDbForTesting();
      const second = getWebDb();

      expect(second).toBeInstanceOf(Kysely);
      expect(second).not.toBe(first);
    });

    it("Better Auth用のDialect（接続プール）とは別のものを使う", () => {
      setSqlEnv();

      const betterAuthDialect = createBetterAuthMssqlDialect();
      const webDb = getWebDb();

      expect(betterAuthDialect).toBeInstanceOf(MssqlDialect);
      expect(webDb).toBeInstanceOf(Kysely);
      // Better Auth用は呼ぶたびに新しいDialectを返し、業務用のインスタンスとは共有しない
      expect(createBetterAuthMssqlDialect()).not.toBe(betterAuthDialect);
    });
  });
});
