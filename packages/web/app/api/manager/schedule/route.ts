/**
 * /api/manager/schedule
 * 管理者による1on1予定の登録（POST。人間判断により確定）と、
 * 自分が登録した予定の一覧取得（GET。後から追加）。
 *
 * 【保存内容】managerUserId・scheduleDateのみ（既存004migrationの人間判断を維持）。
 * リクエストボディにmemberUserId（対象メンバー）が含まれていても、DBには保存しない
 * （Q1=B確定：画面上の入力項目として表示はするが、現行DBスキーマを変更しない）。
 *
 * 【重複について】同一管理者・同一日の複数回登録を許可する（Q2=A確定。UNIQUE制約は
 * 追加しない）。
 *
 * 保存先をインメモリからSQL（Connection境界付きKysely実装）へ移行した。
 * POSTの入出力・エラーコードは変更していない。GETは、ログイン中の管理者自身が登録した
 * 予定（解決したconnection_id・manager_user_idに一致するもの）だけを返す。
 *
 * 【今回のスコープ外】編集・削除API（Q3=A確定、後続で検討）。
 */
import { NextResponse } from "next/server";
import { authenticateManager, isValidDateString } from "./_shared";

export async function POST(request: Request) {
  const authResult = await authenticateManager();
  if (!authResult.ok) return authResult.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const scheduleDate = (body as { scheduleDate?: unknown }).scheduleDate;
  if (typeof scheduleDate !== "string" || !isValidDateString(scheduleDate)) {
    return NextResponse.json(
      { error: "Bad Request", detail: "invalid scheduleDate" },
      { status: 400 },
    );
  }

  try {
    // connectionId・managerUserIdはサーバー側で解決した値のみ（クライアント由来の値は使わない）。
    await authResult.repositories.scheduleRepository.insertSchedule(
      authResult.connectionId,
      authResult.managerUserId,
      scheduleDate,
    );
    return NextResponse.json({ status: "registered" }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

/**
 * GET：ログイン中の管理者自身の1on1予定一覧。
 * 認証・Connection解決・manager認可はPOSTと同一の経路（authenticateManager）を通る。
 * 他の管理者・他Connectionの予定は返さない（検索条件をconnection_id・manager_user_idで固定する）。
 * レスポンスは既存の一覧API（GET /api/manager/candidates）と同じ形（配列を1つのキーに入れる）。
 */
export async function GET() {
  const authResult = await authenticateManager();
  if (!authResult.ok) return authResult.response;

  try {
    const schedules = await authResult.repositories.scheduleRepository.findSchedulesByManager(
      authResult.connectionId,
      authResult.managerUserId,
    );
    return NextResponse.json({ schedules }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
