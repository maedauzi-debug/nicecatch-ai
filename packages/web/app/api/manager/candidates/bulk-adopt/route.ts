/**
 * POST /api/manager/candidates/bulk-adopt
 * 管理者による複数候補の一括採用（FR-407：レビュー負荷の軽減）。
 *
 * body: { candidateIds: number[] }
 *
 * 【原子性についての設計判断】_shared.ts の authorizeManagerForCandidates を参照。
 * 全candidateIdの存在確認・配下メンバー確認を事前に全件行い、1件でも失敗すれば
 * どの候補も更新しない（全体を拒否する）。全件パスした場合のみ実際の更新を行う。
 *
 * 【仕様】単一採用API（[id]/adopt/route.ts）と同じく、採用者・採用日時は保存しない
 *。status = 'adopted' のみを更新する。
 */
import { NextResponse } from "next/server";
import { authorizeManagerForCandidates } from "../_shared";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const candidateIds = (body as { candidateIds?: unknown })?.candidateIds;
  if (
    !Array.isArray(candidateIds) ||
    candidateIds.length === 0 ||
    !candidateIds.every((id) => typeof id === "number" && Number.isInteger(id))
  ) {
    return NextResponse.json(
      { error: "Bad Request", detail: "candidateIds must be a non-empty array of integers" },
      { status: 400 },
    );
  }

  const auth = await authorizeManagerForCandidates(candidateIds as number[]);
  if (!auth.ok) return auth.response;

  try {
    // 候補ごとのUPDATEをやめ、一括更新（updateStatusBulk）に変更した。
    // 以前は候補の数だけUPDATEを繰り返しており、途中で失敗すると、それまでの更新だけが
    // 確定した状態（部分更新）が残りうる一方、レスポンスは500になるため、
    // どこまで採用されたのかを呼び出し側が判断できなかった。
    // updateStatusBulkは全件更新できた場合だけ確定するため、500が返ったときは
    // 1件も採用されていないことが保証される。
    await auth.repositories.candidateRepository.updateStatusBulk(
      auth.connectionId,
      candidateIds as number[],
      "adopted",
    );
    return NextResponse.json({ status: "adopted", count: candidateIds.length }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
