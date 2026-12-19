/**
 * 認証後のIdentity / Connection解決とMembership認可（Web Track B-1 + B-2）。
 *
 * 【解決の流れ（すべてサーバー側。クライアントからの入力は一切使わない）】
 *   1. Better Authのセッション（Cookie） → NiceCatchユーザー（[user].id）
 *   2. そのユーザーのMicrosoftアカウント（Better Auth listUserAccounts：[account].issuer・accountId）
 *        issuer  = ログイン時にBetter Authがid_tokenのissと照合済みの値
 *                  （https://login.microsoftonline.com/{tenantId}/v2.0）→ Entra Tenant ID
 *        accountId = Entra Object ID（oid）
 *   3. Tenant ID → M_CONNECTION（external_tenant_id一致・status='active'）→ connection_id
 *   4. (connection_id, [user].id) → ORGANIZATION_MEMBERSHIP → organization_id・role・m_user_id
 *   5. m_user_idが未設定、またはログイン中のEntra Object IDと一致しない → 未リンク
 *
 * 【信用しないもの】リクエストのクエリ・ボディ・ヘッダーに含まれるconnection_id・tenant ID・
 * user IDは参照しない（この関数はセッションCookie以外のリクエスト内容を受け取らない）。
 *
 * 【roleの扱い】ORGANIZATION_MEMBERSHIP.roleは「Organization/Connectionへのアクセス権・
 * 管理権限」としてコンテキストに載せるだけで、管理者（manager）判定には使わない。
 * 業務上の上司・部下関係はM_ORG_RELATIONで判定する。
 *
 * 【MEMBERSHIP_INACTIVE】ORGANIZATION_MEMBERSHIPにstatus列は存在しない（010で追加しない
 * と決定済み）。そのため現行スキーマでは「Membershipが無効」を判定できず、この理由コードは
 * 型として定義するのみで、現時点では返さない（人間判断事項として保留）。
 *
 * 【emailを使わない】解決にはemailを一切使わない（同じemailのA/Bユーザーを統合しない）。
 */
import { NextResponse } from "next/server";
import type { Kysely } from "kysely";
import { auth } from "./auth";
import { getWebDb, type WebDatabase } from "./db";

export type ConnectionContextReason =
  | "CONNECTION_NOT_REGISTERED"
  | "MEMBERSHIP_NOT_FOUND"
  | "MEMBERSHIP_INACTIVE"
  | "M_USER_NOT_LINKED";

/** Business APIが利用する、サーバー側で確定したConnectionコンテキスト */
export interface ConnectionContext {
  connectionId: string;
  organizationId: string;
  /** Better AuthのユーザーID（[user].id = ORGANIZATION_MEMBERSHIP.nicecatch_user_id） */
  nicecatchUserId: string;
  /** そのConnectionにおけるM_USER.user_id（= Entra Object ID） */
  mUserId: string;
  /**
   * このConnectionのEntra Tenant ID
   * （M_CONNECTION.external_tenant_id と一致する値）。
   * Teamsディープリンクの tenantId パラメータに使う。
   * 値はログイン時のissuerから取り出し、M_CONNECTIONとの一致を確認済みのもの
   * （クライアントから渡された値ではない）。
   */
  externalTenantId: string;
  /** ORGANIZATION_MEMBERSHIP.role（アクセス権・管理権限。manager判定には使わない） */
  membershipRole: string;
}

export type ConnectionContextResult =
  | { ok: true; context: ConnectionContext }
  | { ok: false; status: 401 | 403 | 503; reason?: ConnectionContextReason };

/** ログイン中ユーザーのMicrosoftアカウント（Better Authが保持する[account]の一部） */
export interface LinkedAccount {
  providerId: string;
  issuer: string;
  accountId: string;
}

/** Connection解決・Membership確認に必要なDB参照（テストで差し替えられるよう分離） */
export interface ConnectionDirectory {
  findActiveConnectionsByTenantId(
    tenantId: string,
  ): Promise<{ connectionId: string; organizationId: string }[]>;
  findMembership(
    connectionId: string,
    nicecatchUserId: string,
  ): Promise<{ organizationId: string; role: string; mUserId: string | null } | undefined>;
}

const MICROSOFT_PROVIDER_ID = "microsoft";
const ENTRA_V2_ISSUER =
  /^https:\/\/login\.microsoftonline\.com\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/v2\.0$/i;

/**
 * Entra ID v2.0のissuerからTenant IDを取り出す。形式が完全に一致しない場合はundefined
 * （推測で取り出さない）。
 */
export function parseEntraTenantIdFromIssuer(issuer: string): string | undefined {
  const m = ENTRA_V2_ISSUER.exec(issuer);
  return m ? m[1]!.toLowerCase() : undefined;
}

/**
 * NiceCatchユーザーとそのMicrosoftアカウントから、Connectionコンテキストを解決する。
 * 引数はすべてサーバー側で取得した値であること（呼び出し元：getConnectionContext）。
 */
export async function resolveConnectionContext(params: {
  nicecatchUserId: string;
  accounts: readonly LinkedAccount[];
  directory: ConnectionDirectory;
}): Promise<ConnectionContextResult> {
  const { nicecatchUserId, accounts, directory } = params;

  // B-1：Entra Identity。Microsoftアカウントがちょうど1件でない場合は、どのTenantとして
  // 扱うべきかを一意に決められないため拒否する（推測で選ばない）。
  const microsoftAccounts = accounts.filter((a) => a.providerId === MICROSOFT_PROVIDER_ID);
  if (microsoftAccounts.length !== 1) {
    return { ok: false, status: 403, reason: "CONNECTION_NOT_REGISTERED" };
  }
  const account = microsoftAccounts[0]!;
  const tenantId = parseEntraTenantIdFromIssuer(account.issuer);
  const entraObjectId = account.accountId;
  if (!tenantId || !entraObjectId) {
    return { ok: false, status: 403, reason: "CONNECTION_NOT_REGISTERED" };
  }

  // B-1：Tenant → M_CONNECTION。未登録・停止中は拒否。1つに定まらない場合も拒否する。
  const connections = await directory.findActiveConnectionsByTenantId(tenantId);
  if (connections.length !== 1) {
    return { ok: false, status: 403, reason: "CONNECTION_NOT_REGISTERED" };
  }
  const connection = connections[0]!;

  // B-2：解決したConnection内のMembershipだけを参照する。
  const membership = await directory.findMembership(connection.connectionId, nicecatchUserId);
  if (!membership || membership.organizationId !== connection.organizationId) {
    return { ok: false, status: 403, reason: "MEMBERSHIP_NOT_FOUND" };
  }
  // M_USERとのリンク：m_user_idが未設定、またはログイン中のEntra Object IDと異なる場合は未リンク
  // （M_USERの実在はFK_MEMBERSHIP_M_USER (connection_id, m_user_id) → M_USERで保証される）。
  if (!membership.mUserId || membership.mUserId.toLowerCase() !== entraObjectId.toLowerCase()) {
    return { ok: false, status: 403, reason: "M_USER_NOT_LINKED" };
  }

  return {
    ok: true,
    context: {
      connectionId: connection.connectionId,
      organizationId: connection.organizationId,
      nicecatchUserId,
      mUserId: membership.mUserId,
      // issuerから取り出し、M_CONNECTION.external_tenant_idと一致することを
      // 確認済みのTenant ID（findActiveConnectionsByTenantIdの検索キー）。
      externalTenantId: tenantId,
      membershipRole: membership.role,
    },
  };
}

/** Web共通DB（lib/db.ts）を使うConnectionDirectoryの実装 */
export function createKyselyConnectionDirectory(db: Kysely<WebDatabase>): ConnectionDirectory {
  return {
    async findActiveConnectionsByTenantId(tenantId) {
      const rows = await db
        .selectFrom("M_CONNECTION")
        .select(["connection_id", "organization_id"])
        .where("external_tenant_id", "=", tenantId)
        .where("status", "=", "active")
        .execute();
      return rows.map((r) => ({
        connectionId: r.connection_id,
        organizationId: r.organization_id,
      }));
    },
    async findMembership(connectionId, nicecatchUserId) {
      const row = await db
        .selectFrom("ORGANIZATION_MEMBERSHIP")
        .select(["organization_id", "role", "m_user_id"])
        .where("connection_id", "=", connectionId)
        .where("nicecatch_user_id", "=", nicecatchUserId)
        .executeTakeFirst();
      return row
        ? { organizationId: row.organization_id, role: row.role, mUserId: row.m_user_id }
        : undefined;
    },
  };
}

/**
 * リクエストのセッションCookieから、Connectionコンテキストを解決する（Business API用の入口）。
 * headersはBetter Authのセッション照合にのみ使い、他のヘッダー・クエリ・ボディは参照しない。
 */
export async function getConnectionContext(headers: Headers): Promise<ConnectionContextResult> {
  const session = await auth.api.getSession({ headers });
  if (!session) return { ok: false, status: 401 };

  const db = getWebDb();
  if (!db) {
    // 業務DBの接続先が未設定の環境（ローカル開発等）では、認可を判断できないため拒否する。
    return { ok: false, status: 503 };
  }

  const accounts = await auth.api.listUserAccounts({ headers });
  return resolveConnectionContext({
    nicecatchUserId: session.user.id,
    accounts: accounts.map((a) => ({
      providerId: a.providerId,
      issuer: a.issuer,
      accountId: a.accountId,
    })),
    directory: createKyselyConnectionDirectory(db),
  });
}

/** 認可失敗時のレスポンス。理由コード以外（Tenant・Organization・他ユーザーの情報）は返さない */
export function connectionContextErrorResponse(
  result: Extract<ConnectionContextResult, { ok: false }>,
): NextResponse {
  if (result.status === 401) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (result.status === 503) {
    return NextResponse.json({ error: "Service Unavailable" }, { status: 503 });
  }
  return NextResponse.json({ error: "Forbidden", reason: result.reason }, { status: 403 });
}
