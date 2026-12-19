/**
 * Web共通のAzure SQL接続基盤（Managed Identity認証、Kysely MssqlDialect経由）。
 * 対応：Web Track B-3（Web側DB接続基盤）。
 *
 * 【責務】
 *   - Azure SQLへの接続生成（createAzureSqlConnectionFactory）
 *   - Kysely MssqlDialect（接続プール）の生成（createAzureSqlMssqlDialect）
 *   - NiceCatch業務Repository用のKyselyインスタンス（getWebDb）
 * Better Auth用の接続（lib/betterAuthMssql.ts）も、接続生成・Dialect生成はこのモジュールを
 * 使う。ただしKyselyインスタンス（＝接続プール）はBetter Auth用と業務用で分ける
 * （Better Authは受け取ったDialectから自身のKyselyを生成する。業務用はgetWebDbが生成する）。
 *
 * 【Better AuthとKyselyインスタンスを共有しない理由】
 * @better-auth/kysely-adapterは、リポジトリルートのkysely（0.29.5）からKysely・sqlを
 * importしている。Web側で生成するKysely（packages/webの依存：0.28.17）のインスタンスを
 * Better Authへ渡すと、ログイン経路のクエリで異なるバージョンのsqlフラグメントが混在する
 * （未検証）。既存のBetter Auth経路（Dialectを渡し、Better Auth側でKyselyを生成する）は
 * 実機で動作しているため変更しない。
 *
 * 【トークンのライフサイクル】
 * Tediousの接続オプション（アクセストークン）は接続確立時に一度だけ評価される。そのため、
 * プールが新しい接続を作るたびに、ManagedIdentityCredentialからトークンを取得し直す
 * （functions側azureSqlConnection.tsの「プール作成時に1回だけ取得」方式は採らない）。
 * 既存接続の扱いは、KyselyのMssqlDriver（tarnプール）に委ねる：
 *   - 取得時に"select 1"で検証し、失敗した接続は破棄して新しく作る（validateConnections既定値）
 *   - 未使用の接続はidleTimeoutMillis経過後に破棄される（min: 0のため、アイドル時は0本まで減る）
 * トークンの有効期限切れ後も確立済み接続が使えるか、ManagedIdentityCredentialが内部で
 * トークンをキャッシュ・更新するか、はAzure側の仕様に依存し、このモジュールでは断定しない
 * （上記の検証・破棄により、使えない接続は新しいトークンの接続に置き換わる設計とする）。
 *
 * 【Managed Identity】DefaultAzureCredentialは使わない。Web AppにはEntra IDログイン用の
 * AZURE_CLIENT_ID・AZURE_CLIENT_SECRET・AZURE_TENANT_IDが設定されており、
 * DefaultAzureCredentialだとService Principal認証が誤って選ばれるため。
 *
 * 【環境変数】AZURE_SQL_SERVER・AZURE_SQL_DATABASEのみを使う。未設定の環境（ローカル開発等）
 * ではundefinedを返し、呼び出し側の既存フォールバックに委ねる。新しいシークレットは使わない。
 */
import { Kysely, MssqlDialect, type Generated } from "kysely";
import * as Tedious from "tedious";
import * as Tarn from "tarn";
import { ManagedIdentityCredential } from "@azure/identity";

const AZURE_SQL_TOKEN_SCOPE = "https://database.windows.net/.default";

/** プール設定。既存のBetter Auth用設定（min 0・max 10）を維持し、アイドル破棄時間を明示する */
const POOL_OPTIONS = { min: 0, max: 10, idleTimeoutMillis: 30_000 } as const;

export interface AzureSqlConnectionConfig {
  server: string;
  database: string;
}

/** アクセストークンの取得元（テストでモックできるよう、getTokenだけを要求する） */
export interface AzureSqlTokenSource {
  getToken(scope: string): Promise<{ token: string } | null>;
}

/**
 * NiceCatch業務Repository用のテーブル型。実際に参照する列だけを定義する
 * （業務Repositoryの実装時（B-4以降）に、使用するテーブル・列を追加する）。
 * 列の型・NULL可否は実DB（2026-09-27 READ ONLY確認）に合わせている。
 */
export interface WebDatabase {
  /** Entra Tenant → Connectionの解決に使う */
  M_CONNECTION: {
    connection_id: string;
    organization_id: string;
    external_tenant_id: string;
    status: string;
  };
  /** Connection単位のMembership確認に使う */
  ORGANIZATION_MEMBERSHIP: {
    connection_id: string;
    nicecatch_user_id: string;
    organization_id: string;
    role: string;
    m_user_id: string | null;
  };
  /**
   * 候補。candidate_idはbigint（ドライバーから文字列で返る場合があるため、
   * 読み取り側で数値へ変換する）。
   */
  T_CANDIDATE: {
    candidate_id: number | string;
    connection_id: string;
    team_id: string;
    channel_id: string;
    message_id: string;
    /** スレッドの親（ルート）メッセージID。既存行はNULL */
    parent_message_id: string | null;
    signal_type: string;
    actor_user_id: string;
    message_date: Date;
    detected_at: Date;
    action_detail: string | null;
    summary: string | null;
    evidence_text: string | null;
    categories: string | null;
    confidence: string | null;
    knowledge_candidate: boolean;
    suggested_questions: string | null;
    status: string;
    self_review_deadline: Date;
    self_use_flag: boolean;
    hide_reason_type: string | null;
    hide_reason_note: string | null;
    hidden_by: string | null;
    deleted_at: Date | null;
    /**
     * 論理削除の理由。CHECK制約
     * CK_CANDIDATE_DELETED_REASONで 'terminated_user' / 'self_request' / NULL に限定。
     */
    deleted_reason: string | null;
  };
  /**
   * 候補へのコメント（本人＝FR-603・管理者＝FR-403）。
   * comment_idはIDENTITY（登録時は指定しないためGenerated）。bigintのため、ドライバーから
   * 文字列で返る場合に備えて読み取り側で数値へ変換する。created_atはDEFAULT
   * sysutcdatetime()が設定されているためGeneratedとする（登録時に値を渡さない）。
   * FK_COMMENT_CANDIDATE（candidate_id → T_CANDIDATE、ON DELETE CASCADE）と
   * FK_COMMENT_USER（connection_id, author_user_id → M_USER）により、コメントは
   * 同じConnectionの実在ユーザーが実在候補に対して付けたものに限られる
   * （2026-10-08 READ ONLYで確認）。
   */
  T_CANDIDATE_COMMENT: {
    comment_id: Generated<number | string>;
    candidate_id: number | string;
    connection_id: string;
    author_type: string;
    author_user_id: string;
    comment_text: string;
    created_at: Generated<Date>;
  };
  /** 候補の相手（counterpart）。connection_idを持つ */
  T_CANDIDATE_COUNTERPART: {
    candidate_id: number | string;
    connection_id: string;
    user_id: string;
  };
  /**
   * 組織上下関係（manager → member）。valid_from・valid_toはDATE型。
   * FK_ORG_MANAGER・FK_ORG_MEMBER（connection_id, *_user_id → M_USER）により、managerとmemberは
   * 同じConnectionのM_USERである。
   */
  M_ORG_RELATION: {
    connection_id: string;
    manager_user_id: string;
    member_user_id: string;
    valid_from: Date;
    valid_to: Date | null;
  };
  /**
   * 1on1予定。schedule_idはIDENTITY（登録時は指定しないためGenerated）。
   * bigintのため、ドライバーから文字列で返る場合に備えて読み取り側で数値へ変換する。
   * FK_ONE_ON_ONE_SCHEDULE_MANAGER（connection_id, manager_user_id → M_USER）により、
   * 管理者は同じConnectionのM_USERである。
   */
  T_ONE_ON_ONE_SCHEDULE: {
    schedule_id: Generated<number | string>;
    connection_id: string;
    manager_user_id: string;
    schedule_date: Date;
  };
}

let credential: ManagedIdentityCredential | undefined;
function getManagedIdentityCredential(): ManagedIdentityCredential {
  credential ??= new ManagedIdentityCredential();
  return credential;
}

/** 環境変数からAzure SQLの接続先を読む。どちらかが未設定ならundefined */
export function readAzureSqlConfigFromEnv(): AzureSqlConnectionConfig | undefined {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  if (!server || !database) return undefined;
  return { server, database };
}

/**
 * Tedious接続を生成する関数を返す。呼ばれるたびにトークンを取得し直す
 * （プールが新しい接続を作るたびに呼ばれる）。
 */
export function createAzureSqlConnectionFactory(
  config: AzureSqlConnectionConfig,
  tokenSource: AzureSqlTokenSource,
): () => Promise<Tedious.Connection> {
  return async () => {
    const tokenResponse = await tokenSource.getToken(AZURE_SQL_TOKEN_SCOPE);
    if (!tokenResponse) {
      throw new Error(
        "Managed Identityからのアクセストークン取得に失敗しました。Azure環境（Managed " +
          "Identityが有効なWeb App等）以外での実行、またはAzure側の権限設定不足の可能性が" +
          "あります。",
      );
    }
    return new Tedious.Connection({
      server: config.server,
      authentication: {
        type: "azure-active-directory-access-token",
        options: {
          token: tokenResponse.token,
        },
      },
      options: {
        database: config.database,
        port: 1433,
        encrypt: true,
        trustServerCertificate: false,
      },
    });
  };
}

/**
 * Azure SQL用のMssqlDialect（＝接続プール1つ分の設定）を生成する。
 * 環境変数が未設定ならundefined。呼ぶたびに新しいDialectを返すため、プールを共有したい
 * 呼び出し側は結果を保持すること（業務用はgetWebDbが保持する）。
 */
export function createAzureSqlMssqlDialect(
  tokenSource: AzureSqlTokenSource = getManagedIdentityCredential(),
): MssqlDialect | undefined {
  const config = readAzureSqlConfigFromEnv();
  if (!config) return undefined;

  return new MssqlDialect({
    tarn: {
      ...Tarn,
      options: { ...POOL_OPTIONS },
    },
    tedious: {
      ...Tedious,
      connectionFactory: createAzureSqlConnectionFactory(config, tokenSource),
    },
  });
}

// Next.jsの開発サーバー等でモジュールが複数回評価されても、プロセス内で業務用の
// 接続プールを1つに保つため、globalThisに保持する。
const globalForWebDb = globalThis as unknown as { __nicecatchWebDb?: Kysely<WebDatabase> };

/**
 * NiceCatch業務Repository用のKyselyインスタンス（プロセス内で1つ）を返す。
 * AZURE_SQL_SERVER・AZURE_SQL_DATABASEが未設定の場合はundefined（業務Repository側で
 * 既存のInMemory等へのフォールバックを判断する）。
 */
export function getWebDb(): Kysely<WebDatabase> | undefined {
  if (globalForWebDb.__nicecatchWebDb) return globalForWebDb.__nicecatchWebDb;
  const dialect = createAzureSqlMssqlDialect();
  if (!dialect) return undefined;
  globalForWebDb.__nicecatchWebDb = new Kysely<WebDatabase>({ dialect });
  return globalForWebDb.__nicecatchWebDb;
}

/** テスト用：業務用Kyselyインスタンスを破棄し、保持を解除する */
export async function destroyWebDbForTesting(): Promise<void> {
  const db = globalForWebDb.__nicecatchWebDb;
  globalForWebDb.__nicecatchWebDb = undefined;
  if (db) await db.destroy();
}
