/**
 * JOB-00：マスタ同期。
 * 対応：基本設計書 4.1節（00:50起動）、要件定義書 FR-107・FR-108・FR-608
 *
 * Entra IDから全社ユーザー情報を取得し、M_USER・M_ORG_RELATION（source="entra"のみ）へ
 * 同期する。CSVインポート（source="csv"）はこのJOBの対象外。
 *
 * 【エラー処理方針（確定済み仕様）】
 * Q1：upsertUser 1件の失敗を検知した時点でJOB-00全体を失敗として停止する。
 *     try/catchで握りつぶさない・continueしない・後続ユーザーを処理しない・
 *     例外を上位へ伝播する。
 * Q2：M_USER同期完了後にsyncEntraRelationsが失敗した場合、既に成功したM_USER更新は
 *     ロールバックせず残す。JOB-00自体は失敗扱いとし、例外を上位へ伝播する。
 *     横断トランザクション機構は追加しない。
 * 上記2点はいずれも、特別なエラーハンドリングコードを「追加しない」ことで実現する。
 * try/catchを持たない単純な実装のままにすることが、確定仕様を満たす実装である。
 *
 * 【Graph API方式（確定済み・未解決リスクあり）】
 * $expand=manager($select=id) を使用する。Application permission（クライアント
 * クレデンシャルフロー）でmanager情報取得が実際に利用可能かどうかは、Microsoft公式
 * ドキュメント上「Not supported」の記載がある一方、実務での成功例も確認されており、
 * この環境では実測もできないため、利用可否のいずれにも確定しない。これは実装とは
 * 独立した「未解決の外部仕様リスク」として扱う。
 */
import type { Client } from "@microsoft/microsoft-graph-client";
import { withThrottleRetry } from "@nicecatch/shared";
import type { UserRepository, EntraUserRecord } from "../repositories/userRepository";
import type { OrgRelationRepository } from "../repositories/orgRelationRepository";

export interface RunJob00Params {
  /** M_USER・M_ORG_RELATIONへ書き込むConnection ID（呼び出し元Triggerが決定する） */
  connectionId: string;
  client: Client;
  userRepository: UserRepository;
  orgRelationRepository: OrgRelationRepository;
  /** 同期日時（呼び出し元が決定する。この関数内ではnew Date()等を呼ばない） */
  syncedAtIso: string;
}

export interface RunJob00Result {
  usersSynced: number;
  relationsSynced: number;
}

/** Graph API /users から返る、このJOBが必要とする最小限のフィールド */
interface GraphUserPage {
  value: {
    id: string;
    displayName: string;
    userType: string;
    accountEnabled: boolean;
    mail?: string | null;
    manager?: { id: string };
  }[];
  "@odata.nextLink"?: string;
}

/**
 * Graph APIのuserType文字列をis_guestへ変換する。
 * 対応：Microsoft Graph APIのuser resourceにおけるuserTypeプロパティは
 * "Member"または"Guest"の2値を返す（Microsoft公式ドキュメントの仕様）。
 */
function isGuestFromUserType(userType: string): boolean {
  return userType === "Guest";
}

/**
 * Entra IDの全社ユーザー（マネージャー関係を含む）を、ページングを追いながら取得する。
 * $expand=manager($select=id) により、ユーザー一覧取得と同じ呼び出しでマネージャーの
 * userIdも取得する。
 */
async function fetchAllEntraUsers(
  client: Client,
): Promise<{ user: EntraUserRecord; managerId?: string }[]> {
  const results: { user: EntraUserRecord; managerId?: string }[] = [];

  let page: GraphUserPage = await withThrottleRetry(() =>
    client
      .api("/users")
      .select("id,displayName,userType,accountEnabled,mail")
      .expand("manager($select=id)")
      .get(),
  );

  for (;;) {
    for (const raw of page.value) {
      results.push({
        user: {
          userId: raw.id,
          displayName: raw.displayName,
          isGuest: isGuestFromUserType(raw.userType),
          accountEnabled: raw.accountEnabled,
          mail: raw.mail ?? null,
        },
        managerId: raw.manager?.id,
      });
    }

    const nextLink = page["@odata.nextLink"];
    if (!nextLink) break;
    page = await withThrottleRetry(() => client.api(nextLink).get());
  }

  return results;
}

export async function runJob00(params: RunJob00Params): Promise<RunJob00Result> {
  const { connectionId, client, userRepository, orgRelationRepository, syncedAtIso } = params;

  const entraUsers = await fetchAllEntraUsers(client);

  // M_USER同期を先に完了させる。M_ORG_RELATIONのFK制約（manager_user_id・
  // member_user_idともM_USER.user_idを参照）により、この順序は技術的に必須。
  for (const { user } of entraUsers) {
    // M_USER.connection_id（NOT NULL）のため、Connection IDを渡す。
    // 固定値から、呼び出し元が渡すconnectionIdへ変更した。
    await userRepository.upsertUser(user, syncedAtIso, connectionId);
  }

  // 全社ユーザーのうち、マネージャーが設定されている組み合わせだけを
  // syncEntraRelationsへ渡す（マネージャー未設定のユーザーは対象外。
  // 「上司未設定」の扱いは基本設計書10.2節の既存の仕組み
  // （findMembersWithoutManager）に委ねる。ここで新たに考慮しない）。
  const currentRelations = entraUsers
    .filter((e): e is typeof e & { managerId: string } => e.managerId !== undefined)
    .map((e) => ({ managerUserId: e.managerId, memberUserId: e.user.userId }));

  // M_ORG_RELATION.connection_id（NOT NULL）のため、同じくConnection IDを渡す。
  await orgRelationRepository.syncEntraRelations(currentRelations, syncedAtIso, connectionId);

  return {
    usersSynced: entraUsers.length,
    relationsSynced: currentRelations.length,
  };
}
