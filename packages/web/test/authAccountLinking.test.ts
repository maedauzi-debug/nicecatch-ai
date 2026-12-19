/**
 * lib/auth.ts：暗黙的なアカウント連携の無効化のテスト。
 *
 * 実際のBetter Authインスタンス（lib/auth.ts）を読み込み、設定が反映されていることを確認する。
 * AZURE_SQL_SERVER・AZURE_SQL_DATABASEは未設定のため、DBにはBetter Auth既定の
 * インメモリアダプターが使われる（実DBには接続しない）。
 *
 * 設定がログイン処理でどう効くか（同じemailの既存ユーザーがいる別アカウントは
 * "account not linked"となり、連携されない）は、better-auth 1.7.1の
 * dist/oauth2/link-account.mjs（accountLinking.disableImplicitLinking === trueの分岐）で確認済み。
 * Microsoftでの実際のログイン挙動は、実機で確認する（このテストの対象外）。
 */
import { describe, it, expect, beforeAll, vi } from "vitest";

let options: {
  account?: {
    storeAccountCookie?: boolean;
    accountLinking?: {
      disableImplicitLinking?: boolean;
      enabled?: boolean;
      trustedProviders?: unknown;
    };
  };
  socialProviders?: {
    microsoft?: {
      clientId?: string;
      clientSecret?: string;
      tenantId?: string;
      mapProfileToUser?: unknown;
    };
  };
  session?: { cookieCache?: { enabled?: boolean } };
};

// Web専用のMulti-tenant App Registrationの設定。未設定だとlib/auth.tsは
// 明確にエラーを投げる（Fail-fast）ため、テストでも設定する
// （functions側のTriggerテストが*_JOB01等を設定するのと同じ方式）。
const WEB_CLIENT_ID = "web-client-id-for-test";
const WEB_CLIENT_SECRET = "web-secret-for-test-should-never-leak";

beforeAll(async () => {
  delete process.env.AZURE_SQL_SERVER;
  delete process.env.AZURE_SQL_DATABASE;
  // JOB側の無印環境変数を設定しておき、Web認証がこれらを参照しないことを確認できるようにする
  process.env.AZURE_CLIENT_ID = "job-client-id-should-not-be-used";
  process.env.AZURE_CLIENT_SECRET = "job-secret-should-not-be-used";
  process.env.AZURE_TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  process.env.AZURE_CLIENT_ID_WEB = WEB_CLIENT_ID;
  process.env.AZURE_CLIENT_SECRET_WEB = WEB_CLIENT_SECRET;
  const { auth } = await import("../lib/auth");
  options = auth.options as typeof options;
});

describe("lib/auth：アカウント連携の設定", () => {
  it("暗黙的なアカウント連携が無効化されている（disableImplicitLinking: true）", () => {
    expect(options.account?.accountLinking?.disableImplicitLinking).toBe(true);
  });

  it("信頼済みプロバイダー・連携そのものの無効化など、他の連携設定は追加していない", () => {
    expect(options.account?.accountLinking?.trustedProviders).toBeUndefined();
    expect(options.account?.accountLinking?.enabled).toBeUndefined();
  });

  it("既存の設定（Cookieへのアカウント保存なし・Cookie Cache無効・Microsoftプロバイダー）は変わっていない", () => {
    expect(options.account?.storeAccountCookie).toBe(false);
    expect(options.session?.cookieCache?.enabled).toBe(false);
    expect(options.socialProviders?.microsoft).toBeDefined();
    expect(typeof options.socialProviders?.microsoft?.mapProfileToUser).toBe("function");
  });
});

describe("lib/auth：Web専用Multi-tenant App Registration", () => {
  it("tenantIdが'organizations'（固定テナントではない）", () => {
    expect(options.socialProviders?.microsoft?.tenantId).toBe("organizations");
  });

  it("clientId・clientSecretがWeb専用の環境変数（*_WEB）から読まれている", () => {
    expect(options.socialProviders?.microsoft?.clientId).toBe(WEB_CLIENT_ID);
    expect(options.socialProviders?.microsoft?.clientSecret).toBe(WEB_CLIENT_SECRET);
  });

  it("JOB側の無印環境変数（AZURE_CLIENT_ID / AZURE_CLIENT_SECRET / AZURE_TENANT_ID）を参照していない", () => {
    const microsoft = options.socialProviders?.microsoft;
    expect(microsoft?.clientId).not.toBe(process.env.AZURE_CLIENT_ID);
    expect(microsoft?.clientSecret).not.toBe(process.env.AZURE_CLIENT_SECRET);
    expect(microsoft?.tenantId).not.toBe(process.env.AZURE_TENANT_ID);
  });

  it("Fail-fast：AZURE_CLIENT_ID_WEBが未設定ならlib/auth.tsの読み込みでエラーになる", async () => {
    const saved = process.env.AZURE_CLIENT_ID_WEB;
    delete process.env.AZURE_CLIENT_ID_WEB;
    vi.resetModules();
    await expect(import("../lib/auth")).rejects.toThrow("AZURE_CLIENT_ID_WEB");
    process.env.AZURE_CLIENT_ID_WEB = saved;
    vi.resetModules();
  });

  it("Fail-fast：AZURE_CLIENT_SECRET_WEBが未設定ならlib/auth.tsの読み込みでエラーになる", async () => {
    const saved = process.env.AZURE_CLIENT_SECRET_WEB;
    delete process.env.AZURE_CLIENT_SECRET_WEB;
    vi.resetModules();
    await expect(import("../lib/auth")).rejects.toThrow("AZURE_CLIENT_SECRET_WEB");
    process.env.AZURE_CLIENT_SECRET_WEB = saved;
    vi.resetModules();
  });
});
