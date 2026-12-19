/**
 * GET /api/manager/candidates
 * 管理者候補一覧取得API。
 * 対応：SC-07、一連の設計判断（deleted_at除外・絞込・並び順）。
 *
 * 処理順序：
 * 1. 認証・認可（Better Authセッション取得。authenticateManagerを再利用）
 * 2. 配下メンバー取得・既存可視性判定（getCandidatesForManager。deleted_at除外を含む
 *    filterForManagerに委譲。actorUserIdによる絞込より必ず先に実行する）
 * 3. 今回の絞込（actorUserId／from／to／category。軸内OR・軸間AND）
 * 4. message_date DESCソート
 * 5. toCandidateApiResponseでMapper変換
 * 6. JSONレスポンス
 *
 * 【重要】actorUserIdによる絞込は、既存の配下メンバー判定（filterForManager）の
 * "後"に適用する。これにより、配下外のactorUserIdを指定しても、既存の可視性判定で
 * 除外済みのため、認可バイパスにはならない（単に結果が空配列になるだけ）。
 *
 * 【categoriesについて】CandidateRecord.categoriesは既にstring[]（Repository層で
 * JSON.parse済み）であるため、要素単位の一致判定をLIKE等を使わずTypeScript側で行う。
 *
 * 【今回未実装】ページング。
 */
import { NextResponse } from "next/server";
import { authenticateManager } from "./_shared";
import { bindOrgRelationToConnection } from "@/lib/kyselyOrgRelationRepository";
import { getCandidatesForManager } from "@nicecatch/functions/lib/candidateViewService";
import { toCandidateApiResponse } from "@nicecatch/functions/lib/candidateApiMapper";
import type { CandidateRecord } from "@nicecatch/functions/repositories/candidateRepository";

/** カンマ区切りパラメータを配列にパースする。空要素（連続カンマ・先頭末尾カンマ）は不正値として扱う */
function parseCommaSeparated(value: string): string[] | undefined {
  const parts = value.split(",");
  if (parts.some((p) => p.trim() === "")) return undefined; // 空要素を含む＝不正
  return parts;
}

/** ISO日付文字列として有効かを検証する */
function isValidDateString(value: string): boolean {
  return !Number.isNaN(new Date(value).getTime());
}

export async function GET(request: Request) {
  const auth = await authenticateManager();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);

  const actorUserIdParam = searchParams.get("actorUserId");
  const fromParam = searchParams.get("from");
  const toParam = searchParams.get("to");
  const categoryParam = searchParams.get("category");

  let actorUserIds: string[] | undefined;
  if (actorUserIdParam !== null) {
    actorUserIds = parseCommaSeparated(actorUserIdParam);
    if (!actorUserIds) {
      return NextResponse.json(
        { error: "Bad Request", detail: "invalid actorUserId" },
        { status: 400 },
      );
    }
  }

  if (fromParam !== null && !isValidDateString(fromParam)) {
    return NextResponse.json({ error: "Bad Request", detail: "invalid from" }, { status: 400 });
  }
  if (toParam !== null && !isValidDateString(toParam)) {
    return NextResponse.json({ error: "Bad Request", detail: "invalid to" }, { status: 400 });
  }
  if (fromParam !== null && toParam !== null && new Date(fromParam) > new Date(toParam)) {
    return NextResponse.json({ error: "Bad Request", detail: "from > to" }, { status: 400 });
  }

  let categories: string[] | undefined;
  if (categoryParam !== null) {
    categories = parseCommaSeparated(categoryParam);
    if (!categories) {
      return NextResponse.json(
        { error: "Bad Request", detail: "invalid category" },
        { status: 400 },
      );
    }
  }

  try {
    // 候補・配下メンバーとも、解決したConnectionの中だけを対象にする。
    const { connectionId, repositories } = auth;
    const allCandidates = await repositories.candidateRepository.findAll(connectionId);
    // 既存の可視性判定（配下メンバー・deleted_at除外を含むfilterForManager）を、
    // 今回の絞込より必ず先に適用する（認可バイパス防止）。
    const visibleCandidates = await getCandidatesForManager({
      managerUserId: auth.managerUserId,
      asOfDate: new Date().toISOString(),
      candidates: allCandidates,
      orgRelationRepository: bindOrgRelationToConnection(
        repositories.orgRelationRepository,
        connectionId,
      ),
    });

    const filtered = applyFilters(visibleCandidates, {
      actorUserIds,
      fromParam,
      toParam,
      categories,
    });

    // SC-07確定仕様：message_date DESC。既存の可視性判定関数にソート責務を
    // 混在させないため、Route Handler側で行う。同一message_dateのtie-breakerは
    // 既存資料に明記がないため独自ルールを追加しない（Array.prototype.sortの
    // 安定ソートに委ねる）。
    const sorted = [...filtered].sort((a, b) => (a.messageDate < b.messageDate ? 1 : -1));

    const response = sorted.map(toCandidateApiResponse);
    return NextResponse.json({ candidates: response }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

function applyFilters(
  candidates: readonly CandidateRecord[],
  filters: {
    actorUserIds?: string[];
    fromParam: string | null;
    toParam: string | null;
    categories?: string[];
  },
): CandidateRecord[] {
  return candidates.filter((c) => {
    if (filters.actorUserIds && !filters.actorUserIds.includes(c.actorUserId)) return false;
    if (filters.fromParam !== null && c.messageDate < filters.fromParam) return false;
    if (filters.toParam !== null && c.messageDate > filters.toParam) return false;
    if (filters.categories && !filters.categories.some((cat) => c.categories.includes(cat))) {
      return false;
    }
    return true;
  });
}
