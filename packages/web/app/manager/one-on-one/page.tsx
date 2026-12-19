/**
 * SC-09相当：1on1資料生成画面。
 * 対応：要件定義書 FR-501・FR-506、基本設計書 10.4節
 *
 * 【スコープ】出力形式はMarkdownのみを画面上に表示する（要件は「Markdown・PDFのみ」だが、
 * PDF変換はブラウザの印刷機能に委ねる想定とし、専用のPDF生成処理は実装しない。
 * 「不要な作り込みをしない」方針に基づく判断）。
 * FR-505（前月からの新カテゴリ自動注記）は要件上「任意」のため、今回は対象外。
 *
 * これまでmockCandidatesForManagerを使用していたが、
 * 既存のGET /api/manager/candidatesへ置き換えた（manager/page.tsxで確立した
 * Cookie転送パターンを踏襲）。API仕様・認証方式は変更していない。SC-09が必要とする
 * フィールド（id・messageDate・categories・actorDisplayName・summary・actionDetail・
 * status）は全てCandidateApiResponseに含まれるため、追加の型変換は不要。
 * status===adoptedフィルタ・actorDisplayNameグルーピング・Markdown生成ロジックは
 * 一切変更していない。
 */
import { fetchCandidatesFromApi } from "@/lib/fetchCandidatesFromApi";
import { SampleModeNav } from "@/lib/SampleModeNav";
import { generateOneOnOneMarkdown, type OneOnOneCandidateInput } from "@nicecatch/shared";
import type { CandidateApiResponse } from "@nicecatch/shared";

/**
 * fetchCandidatesFromApiへ処理を集約した。ロジック自体は変更していない。
 */
export async function fetchAdoptedCandidates(): Promise<
  { ok: true; candidates: CandidateApiResponse[] } | { ok: false }
> {
  return fetchCandidatesFromApi("/api/manager/candidates");
}

function toDocInput(c: CandidateApiResponse): OneOnOneCandidateInput {
  return {
    candidateId: c.id ?? 0,
    messageDate: c.messageDate,
    categories: c.categories,
    actorDisplayName: c.actorDisplayName,
    summary: c.summary,
    actionDetail: c.actionDetail,
  };
}

export default async function OneOnOneDocumentPage() {
  const result = await fetchAdoptedCandidates();
  const allCandidates = result.ok ? result.candidates : [];

  // 1on1資料には「採用済み」の候補のみを対象とする（管理者一覧での採用操作を経たもの）
  const adopted = allCandidates.filter((c) => c.status === "adopted");

  // 配下メンバーが複数いる場合、資料は対象者ごとに分ける
  const byActor = new Map<string, typeof adopted>();
  for (const c of adopted) {
    const list = byActor.get(c.actorDisplayName) ?? [];
    list.push(c);
    byActor.set(c.actorDisplayName, list);
  }

  return (
    <>
      <SampleModeNav current="manager" />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <h1 className="text-xl font-semibold text-slate-900">1on1資料</h1>
        <p className="mt-2 text-sm text-slate-600">
          採用済みの行動から、対象者ごとにMarkdown資料を生成します。新しい順に最大5件まで、
          同一カテゴリが連続しないよう自動で調整します。
        </p>

        {!result.ok && (
          <p className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            候補の取得に失敗しました。時間をおいて再度お試しください。
          </p>
        )}

        {byActor.size === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center">
            <p className="text-slate-700">まだ採用された行動がありません。</p>
            <p className="mt-2 text-sm text-slate-500">
              一覧画面で「1on1資料に採用する」を選ぶと、ここに資料が生成されます。
            </p>
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-8">
            {[...byActor.entries()].map(([actorName, candidates]) => {
              const markdown = generateOneOnOneMarkdown(candidates.map(toDocInput), {
                targetName: actorName,
              });
              return (
                <section
                  key={actorName}
                  className="rounded-lg border border-slate-200 bg-white shadow-sm"
                >
                  <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
                    <h2 className="text-sm font-medium text-slate-900">{actorName} さん</h2>
                    <span className="text-xs text-slate-400">{candidates.length}件を採用済み</span>
                  </div>
                  <pre className="overflow-x-auto whitespace-pre-wrap px-5 py-4 text-sm leading-relaxed text-slate-700">
                    {markdown}
                  </pre>
                </section>
              );
            })}
          </div>
        )}

        <footer className="mt-10 border-t border-slate-200 pt-4 text-center text-xs text-slate-500">
          困ったことがあれば、問い合わせ窓口（社内ポータル参照）までご連絡ください。
        </footer>
      </main>
    </>
  );
}
