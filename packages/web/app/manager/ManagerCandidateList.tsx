"use client";

/**
 * 管理者一覧の操作部分（採用・非表示・一括採用）。
 * 対応：FR-403（採用／非表示／コメント操作）、FR-404（非表示理由の選択）、
 * FR-407（複数選択して一括採用）
 *
 * 【ページ全体をクライアントコンポーネントにしない理由】
 * Next.jsのApp Routerでは、状態を持つ部分だけを"use client"に切り出し、
 * それ以外（ダッシュボード等）はサーバーコンポーネントのまま保つのが基本方針。
 * 過剰な作り込みを避けるため、状態管理はReactのuseStateのみで完結させ、
 * 外部の状態管理ライブラリは導入しない。採用・非表示・一括採用は
 * 実API接続済み（GET /api/manager/candidates/[id]/adopt等）。
 *
 * 【FR-403「コメント追加」について】今回はコメントの追記UIまでは実装しない。
 * 採用・非表示という状態遷移の実装を優先し、コメントは次の対応候補とする
 * （過剰な作り込みを避けるため、一度にすべてを実装しない）。
 *
 * 「元メッセージを見る」というSC-08（管理者：候補詳細）への
 * 遷移リンクが残っていたが、基本設計書に明記の通りSC-08は意図的に未実装（一覧内へ
 * 機能統合する設計）のため実際には404となる。存在しない画面への誘導を避けるため、
 * リンク自体を削除した（新規画面の追加ではなく、機能しないリンクの除去）。
 */
import { useState } from "react";
import { getStatusBadge } from "@/lib/statusBadge";
import { buildTeamsMessageDeepLink } from "@/lib/teamsDeepLink";
import type { CandidateApiResponse, CandidateComment } from "@nicecatch/shared";

function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

const CONFIDENCE_LABEL: Record<CandidateApiResponse["confidence"], string> = {
  high: "高",
  medium: "中",
  low: "低",
};

/** FR-404：非表示理由の選択肢。Candidate型のhideReasonTypeと同じ語彙を使う */
const HIDE_REASONS: NonNullable<CandidateApiResponse["hideReasonType"]>[] = [
  "誤検出",
  "対象外",
  "本人の非公開希望",
  "その他",
];

interface HideReasonPickerProps {
  onCancel: () => void;
  onConfirm: (reasonType: NonNullable<CandidateApiResponse["hideReasonType"]>) => void;
}

/** FR-404：理由を選ばずに非表示にできないようにするための選択UI */
function HideReasonPicker({ onCancel, onConfirm }: HideReasonPickerProps) {
  return (
    <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 p-3">
      <p className="text-xs font-medium text-slate-600">非表示にする理由を選んでください</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {HIDE_REASONS.map((reason) => (
          <button
            key={reason}
            type="button"
            onClick={() => onConfirm(reason)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-400"
          >
            {reason}
          </button>
        ))}
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md px-2.5 py-1 text-xs text-slate-400 hover:text-slate-600"
        >
          キャンセル
        </button>
      </div>
    </div>
  );
}

interface CandidateRowProps {
  candidate: CandidateApiResponse;
  selected: boolean;
  onToggleSelect: (id: number) => void;
  onAdopt: (id: number) => void;
  onHide: (id: number, reasonType: NonNullable<CandidateApiResponse["hideReasonType"]>) => void;
  /** FR-403：管理者コメントの追加 */
  onAddComment: (id: number, text: string) => Promise<void>;
  /** FR-403：保存済みコメントの取得（一覧APIはcommentsを返さないため、行単位で取得する） */
  onLoadComments: (id: number) => Promise<void>;
  /** FR-405：Teamsディープリンクに必要なTenant ID（無ければリンクを出さない） */
  tenantId?: string;
}

function CandidateRow({
  candidate,
  selected,
  onToggleSelect,
  onAdopt,
  onHide,
  onAddComment,
  onLoadComments,
  tenantId,
}: CandidateRowProps) {
  const badge = getStatusBadge(candidate);
  const isPending = candidate.status === "visible_to_manager";
  const [showReasonPicker, setShowReasonPicker] = useState(false);
  const [showCommentInput, setShowCommentInput] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const comments = candidate.comments ?? [];
  // FR-405：必須値（tenantId・groupId・channelId・messageId・parentMessageId）が
  // すべて揃ったときだけリンクを生成する。1つでも欠ければundefinedが返り、
  // リンク自体を表示しない（推測値でURLを作らない）。
  const deepLink = buildTeamsMessageDeepLink({
    tenantId,
    teamId: candidate.teamId,
    channelId: candidate.channelId,
    messageId: candidate.messageId,
    parentMessageId: candidate.parentMessageId,
  });

  /** コメント欄を開くときに、保存済みコメントをAPIから取得する（未取得の場合のみ） */
  async function handleToggleCommentInput() {
    const next = !showCommentInput;
    setShowCommentInput(next);
    if (next && candidate.id !== undefined && candidate.comments === undefined) {
      await onLoadComments(candidate.id);
    }
  }

  async function handleSubmitComment() {
    const trimmed = commentDraft.trim();
    if (trimmed.length === 0 || candidate.id === undefined) return;
    await onAddComment(candidate.id, trimmed);
    setCommentDraft("");
    setShowCommentInput(false);
  }

  return (
    <li className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* FR-407：一括採用のための複数選択。採用済み・非表示済みのものは選択対象外 */}
          {isPending && candidate.id !== undefined && (
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect(candidate.id!)}
              aria-label={`${candidate.actorDisplayName}の候補を選択`}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
          )}
          <time dateTime={candidate.messageDate} className="text-sm text-slate-500">
            {formatDate(candidate.messageDate)}
          </time>
          <span className="text-sm font-medium text-slate-900">{candidate.actorDisplayName}</span>
          {candidate.counterpartUserIds.length > 0 && (
            <span className="text-xs text-slate-400">
              ← {candidate.counterpartUserIds.join("、")}
            </span>
          )}
        </div>
        <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${badge.colorClass}`}>
          {badge.label}
        </span>
      </div>

      <p className="mt-3 text-base leading-relaxed text-slate-800">{candidate.summary}</p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {candidate.categories.map((category) => (
          <span
            key={category}
            className="rounded-md bg-indigo-50 px-2 py-1 text-xs text-indigo-800"
          >
            {category}
          </span>
        ))}
        <span className="ml-1 text-xs text-slate-400">
          信頼度：{CONFIDENCE_LABEL[candidate.confidence]}
        </span>
      </div>

      {candidate.status === "hidden_by_manager" && candidate.hideReasonNote && (
        <p className="mt-2 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-500">
          非表示理由：{candidate.hideReasonType}／{candidate.hideReasonNote}
          <span className="ml-1 text-slate-400">（本人には表示されません）</span>
        </p>
      )}

      <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-3 sm:flex-row sm:items-center sm:justify-between">
        {isPending ? (
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={() => setShowReasonPicker((v) => !v)}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400"
            >
              非表示にする
            </button>
            <button
              type="button"
              onClick={() => candidate.id !== undefined && onAdopt(candidate.id)}
              className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              1on1資料に採用する
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">
            {candidate.status === "adopted" ? "採用済み" : "非表示済み"}
          </span>
        )}

        {/* FR-405：元メッセージへのTeamsディープリンク。必要な値が揃った候補にのみ表示する。
            この列の追加以前に作成された候補はparent_message_idがNULLのため表示されない。 */}
        {deepLink && (
          <a
            href={deepLink}
            target="_blank"
            rel="noopener noreferrer"
            className="self-start rounded py-1 text-sm text-indigo-600 underline hover:text-indigo-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            元メッセージをTeamsで開く
          </a>
        )}

        {/* FR-403：コメント追加。採用・非表示と違い、どの状態の候補にも追記できる
            （コメントはstatusを変えないため、採用済み・非表示済みでも記録する意味がある） */}
        <button
          type="button"
          onClick={handleToggleCommentInput}
          className="self-start rounded py-1 text-sm text-slate-500 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
        >
          コメントを追加
        </button>
      </div>

      {/* FR-403：追加済みコメントの一覧表示（本人・管理者の両方を、投稿者を添えて表示する） */}
      {comments.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5 border-t border-slate-100 pt-3">
          {comments.map((c, i) => (
            <li key={i} className="text-xs text-slate-600">
              <span className="text-slate-400">
                {c.authorType === "manager" ? "あなたのコメント" : "本人のコメント"}：
              </span>
              {c.commentText}
            </li>
          ))}
        </ul>
      )}

      {showCommentInput && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={commentDraft}
            onChange={(e) => setCommentDraft(e.target.value)}
            placeholder="コメントを入力"
            className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="button"
            onClick={handleSubmitComment}
            className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            追加する
          </button>
        </div>
      )}

      {showReasonPicker && (
        <HideReasonPicker
          onCancel={() => setShowReasonPicker(false)}
          onConfirm={(reasonType) => {
            if (candidate.id !== undefined) onHide(candidate.id, reasonType);
            setShowReasonPicker(false);
          }}
        />
      )}
    </li>
  );
}

function EmptyState() {
  return (
    <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center">
      <p className="text-slate-700">まだ確認できる行動が見つかっていません。</p>
      <p className="mt-2 text-sm text-slate-500">
        本人確認期間中の候補は、確認が完了するとここに表示されます。
      </p>
    </div>
  );
}

export function ManagerCandidateList({
  initialCandidates,
  tenantId,
}: {
  initialCandidates: CandidateApiResponse[];
  /**
   * Teamsディープリンクに必要なTenant ID。
   * サーバー側で解決したConnectionコンテキストの値だけが渡る。
   * 解決できなかった場合はundefinedになり、リンクは表示されない。
   */
  tenantId?: string;
}) {
  const [candidates, setCandidates] = useState(initialCandidates);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const pendingCount = candidates.filter((c) => c.status === "visible_to_manager").length;

  function toggleSelect(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function adopt(id: number) {
    // API呼び出し → DB永続化成功 → UI状態更新、の順序を守る。
    // 失敗時はUIを更新せず、既存候補データを不整合な状態にしない。
    try {
      const res = await fetch(`/api/manager/candidates/${id}/adopt`, { method: "POST" });
      if (!res.ok) {
        console.error("採用に失敗しました", res.status);
        return;
      }
    } catch (e) {
      console.error("採用に失敗しました", e);
      return;
    }

    setCandidates((prev) =>
      prev.map((c) => (c.id === id ? { ...c, status: "adopted" as const } : c)),
    );
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  async function hide(id: number, reasonType: NonNullable<CandidateApiResponse["hideReasonType"]>) {
    try {
      const res = await fetch(`/api/manager/candidates/${id}/hide`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reasonType }),
      });
      if (!res.ok) {
        console.error("非表示に失敗しました", res.status);
        return;
      }
    } catch (e) {
      console.error("非表示に失敗しました", e);
      return;
    }

    setCandidates((prev) =>
      prev.map((c) =>
        c.id === id
          ? {
              ...c,
              status: "hidden_by_manager" as const,
              hiddenBy: "manager" as const,
              hideReasonType: reasonType,
            }
          : c,
      ),
    );
  }

  /** FR-407：一括採用。非表示は個別操作のみのため、一括非表示は用意しない */
  async function adoptSelected() {
    const ids = [...selectedIds];
    if (ids.length === 0) return;

    // API呼び出し → DB永続化成功 → UI状態更新、の順序を守る。
    try {
      const res = await fetch("/api/manager/candidates/bulk-adopt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidateIds: ids }),
      });
      if (!res.ok) {
        console.error("一括採用に失敗しました", res.status);
        return;
      }
    } catch (e) {
      console.error("一括採用に失敗しました", e);
      return;
    }

    setCandidates((prev) =>
      prev.map((c) =>
        c.id !== undefined && selectedIds.has(c.id) ? { ...c, status: "adopted" as const } : c,
      ),
    );
    setSelectedIds(new Set());
  }

  /** FR-403：管理者コメントの追加。保存後にGETで取り直し、DBに入った内容をそのまま表示する */
  async function addComment(id: number, text: string) {
    try {
      const res = await fetch(`/api/manager/candidates/${id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commentText: text }),
      });
      if (!res.ok) {
        console.error("コメントの追加に失敗しました", res.status);
        return;
      }
    } catch (e) {
      console.error("コメントの追加に失敗しました", e);
      return;
    }
    await loadComments(id);
  }

  /** FR-403：保存済みコメントの取得（一覧APIはcommentsを返さないため、行単位で取得する） */
  async function loadComments(id: number) {
    try {
      const res = await fetch(`/api/manager/candidates/${id}/comments`);
      if (!res.ok) {
        console.error("コメントの取得に失敗しました", res.status);
        return;
      }
      const body = (await res.json()) as { comments?: CandidateComment[] };
      const comments = body.comments ?? [];
      setCandidates((prev) => prev.map((c) => (c.id === id ? { ...c, comments } : c)));
    } catch (e) {
      console.error("コメントの取得に失敗しました", e);
    }
  }

  return (
    <>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-base font-semibold text-slate-900">一覧</h2>
        <div className="flex flex-wrap items-center gap-3">
          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={adoptSelected}
              className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              選択した{selectedIds.size}件を採用する
            </button>
          )}
          {pendingCount > 0 && (
            <span className="text-sm text-slate-500">未確認 {pendingCount} 件</span>
          )}
        </div>
      </div>

      <div className="mt-4">
        {candidates.length === 0 ? (
          <EmptyState />
        ) : (
          <ul className="flex flex-col gap-4">
            {candidates.map((candidate) => (
              <CandidateRow
                key={candidate.id}
                candidate={candidate}
                selected={candidate.id !== undefined && selectedIds.has(candidate.id)}
                onToggleSelect={toggleSelect}
                onAdopt={adopt}
                onHide={hide}
                onAddComment={addComment}
                onLoadComments={loadComments}
                tenantId={tenantId}
              />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
