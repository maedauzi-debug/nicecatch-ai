/**
 * POST /api/manager/candidates/[id]/hide
 * 管理者による候補の非表示（FR-403・FR-404）。
 *
 * body: { reasonType: "誤検出" | "対象外" | "本人の非公開希望" | "その他", reasonNote?: string }
 *
 * 【仕様】管理者個人のuserId・操作日時は保存しない。
 * hiddenByは既存の "self" | "manager" という役割区分のまま（"manager"を設定する）。
 */
import { NextResponse } from "next/server";
import { authorizeManagerForCandidate, parseCandidateId } from "../../_shared";

// SQL定義（infra/sql/001_init_schema.sql）のCHECK制約と一致する統制語彙。
const VALID_REASON_TYPES = ["誤検出", "対象外", "本人の非公開希望", "その他"] as const;
type ReasonType = (typeof VALID_REASON_TYPES)[number];

function isValidReasonType(value: unknown): value is ReasonType {
  return typeof value === "string" && (VALID_REASON_TYPES as readonly string[]).includes(value);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const candidateId = parseCandidateId(id);
  if (candidateId === undefined) {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const auth = await authorizeManagerForCandidate(candidateId);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }

  const reasonType = (body as { reasonType?: unknown })?.reasonType;
  const reasonNote = (body as { reasonNote?: unknown })?.reasonNote;

  if (!isValidReasonType(reasonType)) {
    return NextResponse.json(
      { error: "Bad Request", detail: "invalid reasonType" },
      { status: 400 },
    );
  }
  if (reasonNote !== undefined && typeof reasonNote !== "string") {
    return NextResponse.json(
      { error: "Bad Request", detail: "invalid reasonNote" },
      { status: 400 },
    );
  }

  try {
    await auth.repositories.candidateRepository.hideByManager(
      auth.connectionId,
      candidateId,
      reasonType,
      reasonNote,
    );
    return NextResponse.json({ status: "hidden_by_manager" }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
