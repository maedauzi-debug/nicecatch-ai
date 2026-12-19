/**
 * Better Auth サーバー側設定。
 * 対応：決定事項（認証方式：Better Auth、認証基盤：Microsoft Entra ID・OIDC）。
 *
 * 【重要：識別子の扱い】
 * Better Auth自身が内部生成する`user.id`は、Entra IDのオブジェクトID（`oid`）とは別物であり、
 * `M_USER.user_id`（＝Entra IDオブジェクトID、infra/sql/001_init_schema.sqlのコメントで確認済み）
 * として扱ってはいけない。
 *
 * Better Auth 1.7.0以降、Microsoft Entra IDプロバイダーは`account.accountId`に
 * 安定した`oid`クレームを使用するよう修正済み（#10204、公式リリースノートで確認済み）。
 * ただし、これに加えて`mapProfileToUser`で`oid`をuserオブジェクトへも明示的に複製し、
 * `account`テーブルへの追加参照なしに、セッションから直接`oid`を取得できるようにする。
 * これにより、`account.accountId`のデフォルト挙動だけに依存しない構成とする。
 *
 * 【環境変数】
 * 実際の値（クライアントID・シークレット・テナントID等）はここでは一切生成しない。
 * 値は環境変数から読み込むのみで、実際のデプロイ時に別途設定される想定
 * （azureSqlConnection.ts・claudeApiClient.ts等、既存の他クライアントと同じパターン）。
 * betterAuth()にdatabaseオプションを
 * 明示的に指定しない場合、Better Authは自動的にインメモリアダプター（プロセス内
 * メモリのみ、リクエスト間・プロセス間で共有されない）にフォールバックする
 * （node_modules/better-auth/dist/db/adapter-base.tsで実コード確認済み）。
 * Azure App Serviceの複数起動サイクル・複数モジュール評価により、これが原因で
 * 「ログイン直後は動くが、その後のAPIリクエストではセッションが見つからず
 * Unauthorizedになる」という不具合が実機で発生した。
 * これを解消するため、Kysely MssqlDialect経由でAzure SQLへ接続する
 * （lib/betterAuthMssql.ts、Managed Identity認証、既存のfunctions側
 * azureSqlConnection.tsと同じ設計方針）。
 *
 * AZURE_SQL_SERVER・AZURE_SQL_DATABASEが未設定の環境（ローカル開発等）では、
 * createBetterAuthMssqlDialect()がundefinedを返し、Better Auth側の既存の
 * インメモリフォールバックがそのまま使われる（ローカル開発の挙動は変更しない）。
 * デフォルトでは、Better Authは
 * session/accountの情報を暗号化してCookie自体にもキャッシュする（Cookie Cache機能）。
 * Microsoft Entra IDから返されるOAuthトークン（access_token/refresh_token/id_token）は
 * サイズが大きく、単一Cookieの上限（約4KB）を超えるため、自動的に複数のCookie
 * （account_data.0/.1/.2）へ分割される。この巨大なCookie群の復号処理で
 * 「Invalid Base64 character: .」という内部エラーが発生し、DB接続への切り替え後も
 * セッション取得（getSession）が失敗する不具合が実機で確認された。
 * 今回のセッション永続化（Azure SQL）自体が目的であり、Cookie Cache機能は必須ではない
 * ため、明示的に無効化する。これにより、Cookieには署名付きの短いsession_tokenのみを
 * 保持し、実際のセッション・アカウント情報は毎回Azure SQLから取得する
 * （やや遅くなるが確実な構成。読み取り頻度・データ量から見て許容範囲）。
 */
import { betterAuth } from "better-auth";
import { createBetterAuthMssqlDialect } from "./betterAuthMssql";

const mssqlDialect = createBetterAuthMssqlDialect();

/**
 *
 * Webのログインだけを複数テナント対応にするため、Web専用のApp Registration
 * （signInAudience = AzureADMultipleOrgs、Delegatedの User.Read のみ）を使う。
 * JOB側（JOB-00/01のA・B）のApp Registration・環境変数・Secretは共有しない。
 *   - JOB-00(A)：AZURE_TENANT_ID / AZURE_CLIENT_ID / AZURE_CLIENT_SECRET（無印）
 *   - JOB-01(A)：*_JOB01、JOB-00(B)：*_JOB00B、JOB-01(B)：*_JOB01B
 * そのため、Web認証からは無印の環境変数を参照しない。
 */
const WEB_ENTRA_TENANT = "organizations";

/**
 * Web認証（Microsoft Entra ID）の設定を環境変数から読む。
 * 必要な環境変数が存在しない場合は、明確なエラーを投げる（undefinedや空文字を
 * プロバイダーへ渡して起動しない）。既存のloadEmailServiceConfigFromEnv
 * （functions側emailService.ts）と同じ方式に合わせ、新しい設定機構は追加しない。
 */
function loadWebEntraConfigFromEnv(env: NodeJS.ProcessEnv = process.env): {
  clientId: string;
  clientSecret: string;
} {
  const clientId = env.AZURE_CLIENT_ID_WEB;
  const clientSecret = env.AZURE_CLIENT_SECRET_WEB;

  if (!clientId) {
    throw new Error("環境変数 AZURE_CLIENT_ID_WEB が設定されていません");
  }
  if (!clientSecret) {
    throw new Error("環境変数 AZURE_CLIENT_SECRET_WEB が設定されていません");
  }

  return { clientId, clientSecret };
}

const webEntraConfig = loadWebEntraConfigFromEnv();

export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
  ...(mssqlDialect
    ? {
        database: {
          dialect: mssqlDialect,
          type: "mssql" as const,
        },
      }
    : {}),
  session: {
    cookieCache: {
      enabled: false,
    },
  },
  account: {
    storeAccountCookie: false,
    // OAuthログイン時の暗黙的なアカウント連携（同じemailの既存ユーザーへ、
    // 新しいMicrosoftアカウントを自動で結び付ける処理）を無効化する。A/Bテナントの
    // ユーザーはemailが同じでも別ユーザーとして扱う方針のため。
    // 既存ユーザーのログイン（(issuer, accountId)で一致するアカウントがある場合）は、
    // email照合の前に確定するため影響しない（better-auth link-account.mjsで確認）。
    // 同じemailの既存ユーザーがいる別アカウントのログインは、連携されずに
    // "account not linked"となる（統合しない）。
    accountLinking: {
      disableImplicitLinking: true,
    },
  },
  socialProviders: {
    microsoft: {
      clientId: webEntraConfig.clientId,
      clientSecret: webEntraConfig.clientSecret,
      // 固定テナントではなく "organizations" を使う。これにより
      // 認可・トークンのエンドポイントが
      // https://login.microsoftonline.com/organizations/oauth2/v2.0/{authorize,token}
      // になり、任意の組織テナントのユーザーがログインできる（AZURE_TENANT_ID_WEBは作らない）。
      // better-auth 1.7.1の実装（node_modules/@better-auth/core/dist/social-providers/
      // microsoft-entra-id.mjs）で次を確認済み：
      //   - :19  const tenant = options.tenantId || "common"（任意の文字列をURLへ埋め込む）
      //   - :80  common/organizations/consumersではissuerの固定検証を行わない
      //   - :90-95 代わりにverifyClaimsで、issuerがトークン自身のtidを指すこと、および
      //            tenant === "organizations" のとき個人アカウント（tid =
      //            9188040d-6c67-4c5b-b112-36a304b66dad）を拒否することを検証する
      // ログイン後の実テナントは、既存のConnection Context（account.issuerからtidを抽出し
      // M_CONNECTION.external_tenant_idへ照合）で判定する。Connection Contextは変更しない。
      tenantId: WEB_ENTRA_TENANT,
      // Entra IDはmanagedユーザーに既定でemailクレームを発行しないため（tenant-mutableかつ
      // 未検証）、oidを安定した識別子として明示的に取得する（Better Auth公式ドキュメント
      // 「Microsoft」の注記に基づく）。
      mapProfileToUser: (profile: Record<string, unknown>) => ({
        // NiceCatch独自のuserオブジェクト拡張フィールド。M_USER.user_idとの照合に使用する。
        entraObjectId: typeof profile.oid === "string" ? profile.oid : undefined,
      }),
    },
  },
  user: {
    additionalFields: {
      entraObjectId: {
        type: "string",
        required: false,
        // 以前は input: false（「クライアントからの直接入力を
        // 禁止し、mapProfileToUser経由のみを許可する」意図）としていたが、実際の
        // Better Auth実装（node_modules/better-auth/dist/db/schema.mjsの
        // parseAdditionalUserInputFromProviderProfile）を確認したところ、
        // input: falseは「OAuthプロバイダーのプロフィールから来た値も含めて
        // 一律に除外する」という、より広い制限であることが判明した。これにより
        // mapProfileToUserが正しくentraObjectIdを返しているにもかかわらず、DBの
        // user.entraObjectId列が常にnullのまま保存されるという不具合が実機で
        // 確認された（サーバーログでmapProfileToUserの戻り値を直接確認して特定）。
        // NiceCatchはsocialProviders.microsoftのみを使用しており、メール/パスワード
        // 等の通常のサインアップフォーム自体が存在しないため、「クライアントが
        // POSTボディでこのフィールドを直接送る」という攻撃経路は実質的に存在しない。
        // そのため、inputオプションを削除し、mapProfileToUser経由の値が正しく
        // DBへ反映されるようにする。
      },
    },
  },
});
