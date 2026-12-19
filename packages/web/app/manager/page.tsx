/**
 * 管理者画面：ダッシュボード＋一覧。
 * 対応：基本設計書 10.2節
 *
 * 【UX方針の反映（10.1節）】
 *   - 用語は「候補」ではなく「見つかった行動」
 *   - スコア表示・ランキング表示・メンバー間の件数比較は行わない
 *     （ダッシュボードの内訳はカテゴリ別のみ。メンバー別の件数ランキングは作らない）
 *   - 非表示は個別操作のみ。一括操作は「採用」のみに限定する（FR-407）
 *   - アクセス制御：自分の配下メンバーのうち、本人確認を経た候補のみ表示（FR-402）。
 *     既存のGET /api/manager/candidatesが配下メンバー判定・可視性判定を行う
 *     （filterForManager経由、deleted_at除外を含む）。
 *
 * これまでmockCandidatesForManager・mockDashboardStatsを
 * 使用していたが、既存のGET /api/manager/candidatesへ置き換えた。API仕様
 *は変更していない。ダッシュボード集計（カテゴリ別傾向・
 * 前月比等）に対応するAPIは現時点で存在しないため、mockDashboardStatsは今回
 * 対象外とする（1on1予定登録・候補一覧とは独立した別範囲の作業）。
 *
 * 【操作（採用・非表示・一括採用）の実装場所】
 * このファイル自体はサーバーコンポーネントのまま保ち、状態を持つ一覧部分だけを
 * ManagerCandidateList（"use client"）に分離している。ダッシュボードのような
 * 静的な表示部分まで丸ごとクライアント化する必要はないため、過剰な作り込みを避けた。
 */
import { mockDashboardStats } from "@/lib/mockDataManager";
import { SampleModeNav } from "@/lib/SampleModeNav";
import { ManagerCandidateList } from "./ManagerCandidateList";
import { fetchCandidatesFromApi } from "@/lib/fetchCandidatesFromApi";
import { getConnectionContext } from "@/lib/connectionContext";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import type { CandidateApiResponse } from "@nicecatch/shared";

interface DashboardSummaryProps {
  totalCount: number;
  unreviewedCount: number;
}

function DashboardSummary({ totalCount, unreviewedCount }: DashboardSummaryProps) {
  return (
    <section
      aria-labelledby="dashboard-heading"
      className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
    >
      <h2 id="dashboard-heading" className="text-sm font-medium text-slate-500">
        {mockDashboardStats.targetPeriod}・{mockDashboardStats.targetTeam}
      </h2>

      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
        {/* 管理者が次に行うべき行動（未確認候補の確認）につながる
            unreviewedCountを、既存statusBadge.tsのamber系（保留・要確認を表す色）
            と同じ意味論で視覚的に強調する。totalCountは補足情報として控えめに表示。 */}
        <div className="rounded-md bg-amber-50 px-3 py-2">
          <p className="text-3xl font-bold text-amber-900">{unreviewedCount}</p>
          <p className="mt-1 text-xs font-medium text-amber-800">確認待ちの行動</p>
        </div>
        <div>
          <p className="text-xl font-semibold text-slate-500">{totalCount}</p>
          <p className="mt-1 text-xs text-slate-400">見つかった行動（累計）</p>
        </div>
      </div>

      {/* カテゴリ別の前月比。個人名を出さない・順位を付けない（10.1節：メンバー間比較の禁止） */}
      <div className="mt-6 border-t border-slate-100 pt-4">
        <h3 className="text-xs font-medium text-slate-500">カテゴリ別の傾向（前月比）</h3>
        <ul className="mt-3 flex flex-col gap-2">
          {mockDashboardStats.categoryTrend.map((row) => {
            const diff = row.thisMonth - row.lastMonth;
            return (
              <li key={row.category} className="flex items-center justify-between text-sm">
                <span className="text-slate-700">{row.category}</span>
                <span className="text-slate-500">
                  {row.thisMonth}件
                  {diff !== 0 && (
                    <span className={diff > 0 ? "ml-2 text-emerald-700" : "ml-2 text-slate-400"}>
                      （前月比{diff > 0 ? "+" : ""}
                      {diff}）
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/**
 * サーバーサイドで、認証Cookieを転送しつつGET /api/manager/candidatesを呼ぶ。
 * Server ComponentからのHTTP fetchはCookieを自動転送しないため、headers()から
 * 明示的にCookieヘッダーを取得して渡す（Next.js App Routerの標準的な手法）。
 * 失敗時はエラー状態として扱い、画面をクラッシュさせない。
 */
/**
 * fetchCandidatesFromApiへ処理を集約した。ロジック自体は変更していない。
 */
export async function fetchManagerCandidates(): Promise<
  { ok: true; candidates: CandidateApiResponse[] } | { ok: false }
> {
  return fetchCandidatesFromApi("/api/manager/candidates");
}

export default async function ManagerDashboardPage() {
  // self/page.tsxと同じ最小の未認証チェック。
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login?redirect=/manager");
  }

  // Teamsディープリンクに必要なTenant IDを、サーバー側で解決した
  // Connectionコンテキストから取得する（クライアントの入力は使わない）。解決できない場合は
  // undefinedのままとし、リンクを表示しない（既存の未認証チェック・リダイレクト条件は
  // 変更しない。ここで403相当になっても、候補一覧APIの応答に判断を委ねる既存の挙動を保つ）。
  const connection = await getConnectionContext(await headers());
  const tenantId = connection.ok ? connection.context.externalTenantId : undefined;

  const result = await fetchManagerCandidates();

  // 並び順は日付降順のみ。ランキング・スコア順ソートは実装しない（10.1節・10.2節）。
  // APIが既にmessage_date DESCで返すため、ここでの追加ソートは不要。
  const candidates = result.ok ? result.candidates : [];

  // totalCount = candidates.length。
  // unreviewedCount = status==="visible_to_manager"の件数。判定基準は基本設計書
  // 536〜537節・SC-06（1264行目付近）「未確認候補件数（配下全体の合計のみ）」＝
  // visible_to_manager状態、という既存仕様に基づく。categoryTrend・targetPeriod・
  // targetTeamは対応する仕様・APIが存在しないため、今回はmockDashboardStatsのまま
  // 維持する。
  const totalCount = candidates.length;
  const unreviewedCount = candidates.filter((c) => c.status === "visible_to_manager").length;

  return (
    <>
      <SampleModeNav current="manager" />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">配下メンバーの見つかった行動</h1>
            <p className="mt-2 text-sm text-slate-600">
              Teams上のやり取りから見つかった行動です。件数やランキングでの比較には使用しません。
            </p>
          </div>
          <Link
            href="/manager/one-on-one"
            className="shrink-0 rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400"
          >
            1on1資料を見る
          </Link>
        </div>

        <div className="mt-6">
          <DashboardSummary totalCount={totalCount} unreviewedCount={unreviewedCount} />
        </div>

        {!result.ok && (
          <p className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            候補の取得に失敗しました。時間をおいて再度お試しください。
          </p>
        )}

        <ManagerCandidateList initialCandidates={candidates} tenantId={tenantId} />

        <footer className="mt-10 border-t border-slate-200 pt-4 text-center text-xs text-slate-500">
          困ったことがあれば、問い合わせ窓口（社内ポータル参照）までご連絡ください。
        </footer>
      </main>
    </>
  );
}
