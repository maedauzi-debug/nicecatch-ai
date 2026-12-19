/**
 * 管理者1on1予定登録の共通処理。
 *
 * 【認可の考え方（修正済み）】監査により、認証のみでManagerロール
 * 自体を判定していなかったため、一般Memberでも予定登録APIを呼べてしまうことが
 * 判明した。基本設計書10.1節に「管理者：M_ORG_RELATIONで部下を持つユーザー：
 * 判定方法＝M_ORG_RELATIONにmanager_user_idとして存在」という既存の明確な判定
 * 基準があるため、この基準に沿って最小限の認可判定を追加する。
 *
 * 管理者はサーバー側で解決したConnectionコンテキストで
 * 特定し（candidates/_shared.tsのresolveManagerContextを共用）、配下メンバーの判定もその
 * Connectionに限定する。
 *
 * 予定の保存先をインメモリのプレースホルダーから、
 * Connection境界付きのKysely実装（lib/kyselyOneOnOneScheduleRepository.ts）へ置き換えた。
 * Repositoryは認可結果と一緒に返し、Route Handlerはそれだけを使う
 * （モジュールのトップレベルでRepositoryを固定生成しない）。
 */
import { NextResponse } from "next/server";
import type { ManagerRepositories } from "@/lib/managerRepositories";
import { resolveManagerContext } from "../candidates/_shared";

export type AuthenticateManagerResult =
  | { ok: true; connectionId: string; managerUserId: string; repositories: ManagerRepositories }
  | { ok: false; response: NextResponse };

/**
 * 認証済み・Connection解決済みであることに加え、基本設計書10.1節の判定方法
 * （M_ORG_RELATIONにmanager_user_idとして存在する＝配下メンバーを1人以上持つ）に基づき、
 * 管理者ロールを持つことを確認する。配下0人の場合は403を返す。
 * POST（登録）・GET（一覧）の両方から共通で使う（同じ認可経路を通す）。
 */
export async function authenticateManager(): Promise<AuthenticateManagerResult> {
  const manager = await resolveManagerContext();
  if (!manager.ok) return manager;
  const { connectionId, managerUserId, repositories } = manager;

  const memberUserIds = await repositories.orgRelationRepository.findMemberUserIds(
    connectionId,
    managerUserId,
    new Date().toISOString(),
  );
  if (memberUserIds.length === 0) {
    return { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }

  return { ok: true, connectionId, managerUserId, repositories };
}

/** YYYY-MM-DD形式かどうかの最小検証（既存資料に日付形式の詳細仕様がないため、最小限の形式チェックのみ） */
export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return !Number.isNaN(new Date(value).getTime());
}
