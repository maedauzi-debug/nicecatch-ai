/**
 * Server ComponentからCandidate一覧系APIを呼び出す共通処理。
 *
 * 【抽出の経緯】self/page.tsx（fetchSelfCandidates）・manager/page.tsx
 * （fetchManagerCandidates）・manager/one-on-one/page.tsx（fetchAdoptedCandidates）の
 * 3箇所に、呼び出すAPIパスだけが異なり、それ以外（headers()からのCookie転送・
 * プロトコル判定・エラーハンドリング・レスポンス型のパース）が完全に同一のロジックが
 * 存在していた。将来この共通ロジックを変更する場合に3箇所を同期して修正する必要が
 * あり、修正漏れのリスクがあったため、共通関数として抽出した。
 *
 * 【変更していないもの】既存の各APIエンドポイント（GET /api/self/candidates・
 * GET /api/manager/candidates）の仕様・認証方式・レスポンス型は一切変更していない。
 * Cookie転送によるセッション認証という既存の認可方式もそのまま維持している。
 */
import { headers } from "next/headers";
import type { CandidateApiResponse } from "@nicecatch/shared";

export type FetchCandidatesResult =
  { ok: true; candidates: CandidateApiResponse[] } | { ok: false };

/**
 * 認証Cookieを転送しつつ、指定したcandidates系APIパスをGETで呼び出す。
 * 失敗時（host未取得・非200・fetch例外）はok:falseを返し、呼び出し元で
 * 画面をクラッシュさせずにエラー状態として扱えるようにする。
 */
export async function fetchCandidatesFromApi(apiPath: string): Promise<FetchCandidatesResult> {
  try {
    const requestHeaders = await headers();
    const host = requestHeaders.get("host");
    const cookie = requestHeaders.get("cookie") ?? "";
    if (!host) return { ok: false };

    const protocol = host.startsWith("localhost") ? "http" : "https";
    const res = await fetch(`${protocol}://${host}${apiPath}`, {
      headers: { cookie },
      cache: "no-store",
    });

    if (!res.ok) return { ok: false };

    const body = (await res.json()) as { candidates: CandidateApiResponse[] };
    return { ok: true, candidates: body.candidates };
  } catch {
    return { ok: false };
  }
}
