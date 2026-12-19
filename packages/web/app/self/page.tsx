/**
 * SC-03 本人：一覧
 * 対応：基本設計書 7.3節（SC-03）
 *
 * UX方針（基本設計書10.1節）を反映：
 *   - 用語は「候補」ではなく「見つかった行動」
 *   - 件数を数値で強調しない（カード形式のみ）
 *   - ゼロ件時は貢献がなかったと受け取られない文面（FR-607）
 *   - 並び順は日付降順のみ（スコア順ソートは実装しない。FR-401）
 *
 * 【操作（振り返りフラグ・コメント）の実装場所】
 * このファイルはサーバーコンポーネントのまま保ち、状態を持つ一覧部分だけを
 * SelfCandidateList（"use client"）に分離している。
 *
 * これまでmockCandidatesForSelfを使用していたが、
 * 既存のGET /api/self/candidatesへ置き換えた。API仕様は変更していない。
 * Server ComponentからのHTTP fetchはCookieを自動転送しないため、
 * 管理者画面で確立したCookie転送パターンを踏襲する。
 */
import { fetchCandidatesFromApi } from "@/lib/fetchCandidatesFromApi";
import { SampleModeNav } from "@/lib/SampleModeNav";
import { SelfCandidateList } from "./SelfCandidateList";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { CandidateApiResponse } from "@nicecatch/shared";

/**
 * fetchCandidatesFromApi（lib/fetchCandidatesFromApi.ts）へ処理を集約した。
 * ロジック自体（Cookie転送・エラーハンドリング）は変更していない。
 */
export async function fetchSelfCandidates(): Promise<
  { ok: true; candidates: CandidateApiResponse[] } | { ok: false }
> {
  return fetchCandidatesFromApi("/api/self/candidates");
}

export default async function SelfCandidateListPage() {
  // 未認証時はログイン画面へ誘導する。GET /api/self/candidatesの
  // 401判定ロジック（route.ts）とは別に、画面レベルでも同じセッション取得APIを
  // 使って判定する（新しい認証方式は導入しない、既存のauth.api.getSessionを再利用）。
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login?redirect=/self");
  }

  const result = await fetchSelfCandidates();

  // 並び順は日付降順のみ。信頼度やAI判定によるソートUIは実装しない（FR-401）。
  // APIが返す順序に依存せず、ここで明示的にソートする（既存方針を維持）。
  const candidates = result.ok
    ? [...result.candidates].sort(
        (a, b) => new Date(b.messageDate).getTime() - new Date(a.messageDate).getTime(),
      )
    : [];

  return (
    <>
      <SampleModeNav current="self" />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10">
        <h1 className="text-xl font-semibold text-slate-900">今月見つかったあなたの行動</h1>
        <p className="mt-2 text-sm text-slate-600">
          Teams上のやり取りから見つかった、あなたの良い行動です。人事評価には使用しません。
        </p>

        {!result.ok && (
          <p className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            候補の取得に失敗しました。時間をおいて再度お試しください。
          </p>
        )}

        <SelfCandidateList initialCandidates={candidates} />

        <footer className="mt-10 border-t border-slate-200 pt-4 text-center text-xs text-slate-500">
          困ったことがあれば、問い合わせ窓口（社内ポータル参照）までご連絡ください。
        </footer>
      </main>
    </>
  );
}
