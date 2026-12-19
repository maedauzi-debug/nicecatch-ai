"use client";

/**
 * 本人一覧の操作部分（振り返りフラグ・コメント追記・全データエクスポート・共有停止／解除）。
 * 対応：FR-602（振り返りに使うフラグ）、FR-603（コメント追記）、FR-609（全データエクスポート）、
 * FR-606（上司への共有停止と、その解除。基本設計書SC-04 操作①・2.2節）
 *
 * これまで振り返りフラグ・コメント・共有停止はいずれも
 * このコンポーネントのReact stateだけを書き換えており、サーバーへ送信していなかった。
 * そのため画面上は操作が成功したように見えても、リロードで元に戻り、共有停止した候補は
 * 3日後にJOB-05がvisible_to_managerへ遷移させて管理者に公開されていた（FR-606・FR-408に
 * 反する状態）。今回、いずれもAPIへ送信してDBへ永続化する形に変更した。
 * 「API呼び出し → 永続化成功 → UI状態更新」の順序は、管理者側（ManagerCandidateList）で
 * 確立済みの既存パターンをそのまま踏襲する。失敗時はUIを
 * 更新しないため、画面が実際のDB状態と食い違ったまま残らない。
 *
 * 【FR-604（削除申請）を実装】deleted_reason 列を追加し、
 * JOB-08に経路②（deleted_reason='self_request' かつ暦日7日経過）を実装した
 * ことで、退職者削除（30日）と区別できるようになったため、本人の削除申請を追加した。
 * 不可逆な操作のため、ワンクリックでは実行せず確認ダイアログを必ず表示する。
 *
 * 【管理者コメントを表示しない】T_CANDIDATE_COMMENTにはauthor_type='manager'のコメントも
 * 保存されるが、管理者コメントを本人へ見せるかは要件に記載がないため、本画面では本人の
 * コメントだけを表示する（安全側。最終判断は人間に委ねる）。
 */
import { useEffect, useRef, useState } from "react";
import { getStatusBadge } from "@/lib/statusBadge";
import { isSelfHideable, isSelfUnhideable } from "@/lib/selfCandidateStatus";
import type { CandidateApiResponse, CandidateComment } from "@nicecatch/shared";

/**
 * CandidateApiResponseにcommentsフィールド（任意）を追加したため、
 * 以前の拡張型（CandidateApiResponse & { comments?: ... }）は不要になった。
 * ただし一覧API（GET /api/self/candidates）はcommentsを返さない（候補ごとの
 * コメントは、カードのコメント欄を開いたときにGETで取得する）。
 */
type SelfCandidate = CandidateApiResponse;

function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

interface CandidateCardProps {
  candidate: SelfCandidate;
  onToggleSelfUse: (id: number) => void;
  onAddComment: (id: number, text: string) => Promise<void>;
  onLoadComments: (id: number) => Promise<void>;
  /** FR-606：候補を、上司に共有しない状態（hidden_by_self）へ遷移させる */
  onHideFromManager: (id: number) => void;
  /** FR-606：本人による非表示を解除し、visible_to_managerへ戻す */
  onUnhideFromManager: (id: number) => void;
  /** FR-604：データの削除を申請する（成功時はtrueを返す） */
  onRequestDeletion: (id: number) => Promise<boolean>;
}

function CandidateCard({
  candidate,
  onToggleSelfUse,
  onAddComment,
  onLoadComments,
  onHideFromManager,
  onUnhideFromManager,
  onRequestDeletion,
}: CandidateCardProps) {
  const badge = getStatusBadge(candidate);
  const [commentDraft, setCommentDraft] = useState("");
  const [showCommentInput, setShowCommentInput] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  // 二重送信の防止：送信中はボタンを無効化し、ハンドラも早期returnする。
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);

  async function handleConfirmDeletion() {
    if (candidate.id === undefined || deleteSubmitting) return;
    setDeleteSubmitting(true);
    setDeleteError(undefined);
    const ok = await onRequestDeletion(candidate.id);
    if (!ok) {
      // 失敗時はダイアログを開いたまま理由を表示する（画面から消えたように見せない）。
      setDeleteError("削除を申請できませんでした。画面を再読み込みして、もう一度お試しください。");
      setDeleteSubmitting(false);
      return;
    }
    // 成功時は一覧から消えるため、この要素自体がアンマウントされる。
  }
  // 本人のコメントだけを表示する（上記ヘッダーコメントの方針）。
  const comments = (candidate.comments ?? []).filter((c) => c.authorType === "self");

  async function handleSubmitComment() {
    const trimmed = commentDraft.trim();
    if (trimmed.length === 0 || candidate.id === undefined) return;
    await onAddComment(candidate.id, trimmed);
    setCommentDraft("");
    setShowCommentInput(false);
  }

  /** コメント欄を開くときに、保存済みコメントをAPIから取得する（未取得の場合のみ） */
  async function handleToggleCommentInput() {
    const next = !showCommentInput;
    setShowCommentInput(next);
    if (next && candidate.id !== undefined && candidate.comments === undefined) {
      await onLoadComments(candidate.id);
    }
  }

  return (
    <li className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      {/* NiceCatchの中心情報である「何が良かったのか」を最初に、
          最も目立つ形で表示する（従来は日時・ステータスが先頭だった）。 */}
      <p className="text-lg font-semibold leading-relaxed text-slate-900">{candidate.summary}</p>

      <div className="mt-3 flex flex-wrap gap-2">
        {candidate.categories.map((category) => (
          <span
            key={category}
            className="rounded-md bg-indigo-50 px-2 py-1 text-xs text-indigo-800"
          >
            {category}
          </span>
        ))}
      </div>

      <div className="mt-3 flex items-start justify-between gap-4">
        <time dateTime={candidate.messageDate} className="text-sm text-slate-500">
          {formatDate(candidate.messageDate)}
        </time>
        <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${badge.colorClass}`}>
          {badge.label}
        </span>
      </div>

      {badge.description ? (
        <p className="mt-2 text-xs leading-relaxed text-slate-500">{badge.description}</p>
      ) : null}

      {/* FR-603：追記済みコメントの一覧表示 */}
      {comments.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5 border-t border-slate-100 pt-3">
          {comments.map((c, i) => (
            <li key={i} className="text-xs text-slate-600">
              <span className="text-slate-400">あなたのコメント：</span>
              {c.commentText}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {/* FR-603：コメント追記の入力欄を開く */}
          <button
            type="button"
            onClick={handleToggleCommentInput}
            className="rounded py-1 text-sm text-slate-500 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
          >
            コメントを追記
          </button>
          {/* FR-606：確認期間中・管理者確認可・採用済みのいずれからも、本人は上司への
              共有を停止できる（要件定義書の意思決定表 項番1・9、基本設計書2.3節）。 */}
          {isSelfHideable(candidate.status) && (
            <button
              type="button"
              onClick={() => candidate.id !== undefined && onHideFromManager(candidate.id)}
              className="rounded py-1 text-sm text-slate-500 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
            >
              上司に共有しない
            </button>
          )}
          {/* FR-606：本人が解除する（基本設計書2.2節：hidden_by_self → visible_to_manager） */}
          {isSelfUnhideable(candidate.status) && (
            <button
              type="button"
              onClick={() => candidate.id !== undefined && onUnhideFromManager(candidate.id)}
              className="rounded py-1 text-sm text-slate-500 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
            >
              共有停止を解除する
            </button>
          )}
          {/* FR-604：データの削除申請。基本設計書2.2節「いずれの状態からも、本人による
              削除申請で物理削除へ遷移する」に従い、どの状態でも申請できる。
              不可逆のため、押すとダイアログが開くだけで実行はしない。 */}
          <button
            type="button"
            onClick={() => setShowDeleteDialog((v) => !v)}
            className="rounded py-1 text-sm text-rose-600 hover:text-rose-800 focus:outline-none focus:ring-2 focus:ring-rose-400"
          >
            このデータを削除する
          </button>
        </div>

        {/* FR-602：振り返りに使うフラグを本人が操作できるようにする */}
        <label className="flex cursor-pointer items-center gap-1.5 py-1 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={candidate.selfUseFlag}
            onChange={() => candidate.id !== undefined && onToggleSelfUse(candidate.id)}
            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
          />
          振り返りに使う
        </label>
      </div>

      {showDeleteDialog && (
        <DeleteRequestDialog
          onCancel={() => {
            setShowDeleteDialog(false);
            setDeleteError(undefined);
          }}
          onConfirm={handleConfirmDeletion}
          submitting={deleteSubmitting}
          errorMessage={deleteError}
        />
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
            追記する
          </button>
        </div>
      )}
    </li>
  );
}

/**
 * FR-604：削除申請の確認ダイアログ。
 *
 * 【ワンクリックで実行しない理由】削除は取り消せない（FR-604「取り消しはできない」）。
 * 誤操作で本人の記録が失われることを防ぐため、必ずこのダイアログを経由させる。
 *
 * 【初期フォーカスをキャンセル側にする理由】ダイアログが開いた直後にEnterキーや
 * スペースキーを押しても、削除が実行されないようにするため。
 */
function DeleteRequestDialog({
  onCancel,
  onConfirm,
  submitting,
  errorMessage,
}: {
  onCancel: () => void;
  onConfirm: () => void;
  submitting: boolean;
  errorMessage?: string;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-request-title"
      className="mt-3 rounded-md border border-rose-200 bg-rose-50 p-4"
    >
      <p id="delete-request-title" className="text-sm font-semibold text-rose-900">
        このデータの削除を申請しますか
      </p>
      <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-xs leading-relaxed text-rose-900">
        <li>これは削除の申請です。</li>
        <li>いますぐ完全に消えるわけではありません。</li>
        <li>保持期間（申請から7日）が過ぎると、データそのものが削除されます。</li>
        <li>申請すると、この候補は一覧に表示されなくなります。</li>
        <li>申請の取り消しは、現在のバージョンでは行えません。</li>
        <li>
          上司に見せたくないだけであれば、削除ではなく「上司に共有しない」で足ります。
          その場合はデータが残り、あなたはいつでも見られます。
        </li>
      </ul>
      {errorMessage ? (
        <p role="alert" className="mt-3 text-xs font-medium text-rose-700">
          {errorMessage}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          ref={cancelRef}
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-400 disabled:opacity-50"
        >
          キャンセル
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={submitting}
          className="rounded-md bg-rose-600 px-3 py-2 text-sm font-medium text-white hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-50"
        >
          {submitting ? "申請中…" : "削除を申請する"}
        </button>
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center">
      <p className="text-slate-700">今月はまだ見つかっていません。</p>
      <p className="mt-2 text-sm text-slate-500">
        チャットに残りにくい形の貢献もありますので、これがあなたの働きのすべてではありません。
      </p>
    </div>
  );
}

export function SelfCandidateList({ initialCandidates }: { initialCandidates: SelfCandidate[] }) {
  const [candidates, setCandidates] = useState(initialCandidates);

  /**
   * FR-602：振り返りに使うフラグ。設定したい値をAPIへ送る（現在値の反転をサーバーに
   * 任せない）。同じリクエストを二重送信しても結果が変わらないようにするため。
   */
  async function toggleSelfUse(id: number) {
    const current = candidates.find((c) => c.id === id);
    if (!current) return;
    const next = !current.selfUseFlag;
    try {
      const res = await fetch(`/api/self/candidates/${id}/self-use`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selfUseFlag: next }),
      });
      if (!res.ok) {
        console.error("振り返りフラグの更新に失敗しました", res.status);
        return;
      }
    } catch (e) {
      console.error("振り返りフラグの更新に失敗しました", e);
      return;
    }
    setCandidates((prev) => prev.map((c) => (c.id === id ? { ...c, selfUseFlag: next } : c)));
  }

  /** FR-603：コメントの追記。保存後にGETで取り直し、DBに入った内容をそのまま表示する */
  async function addComment(id: number, text: string) {
    try {
      const res = await fetch(`/api/self/candidates/${id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commentText: text }),
      });
      if (!res.ok) {
        console.error("コメントの追記に失敗しました", res.status);
        return;
      }
    } catch (e) {
      console.error("コメントの追記に失敗しました", e);
      return;
    }
    await loadComments(id);
  }

  /** FR-603：保存済みコメントの取得（一覧APIはcommentsを返さないため、カード単位で取得する） */
  async function loadComments(id: number) {
    try {
      const res = await fetch(`/api/self/candidates/${id}/comments`);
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

  /**
   * FR-606：上司への共有を停止する。データは削除しない。
   * 管理者側のフィルタリング（visibilityFilter.tsのfilterForManager）がhidden_by_selfを
   * 除外する設計に委ねるため、永続化するのはstatusとhidden_byだけでよい。
   */
  async function hideFromManager(id: number) {
    try {
      const res = await fetch(`/api/self/candidates/${id}/hide`, { method: "POST" });
      if (!res.ok) {
        console.error("共有停止に失敗しました", res.status);
        return;
      }
    } catch (e) {
      console.error("共有停止に失敗しました", e);
      return;
    }
    setCandidates((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, status: "hidden_by_self" as const, hiddenBy: "self" as const } : c,
      ),
    );
  }

  /** FR-606：本人による非表示の解除（基本設計書2.2節：hidden_by_self → visible_to_manager） */
  async function unhideFromManager(id: number) {
    try {
      const res = await fetch(`/api/self/candidates/${id}/unhide`, { method: "POST" });
      if (!res.ok) {
        console.error("共有停止の解除に失敗しました", res.status);
        return;
      }
    } catch (e) {
      console.error("共有停止の解除に失敗しました", e);
      return;
    }
    setCandidates((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, status: "visible_to_manager" as const, hiddenBy: undefined } : c,
      ),
    );
  }

  /**
   * FR-604：データの削除を申請する。成功時は、申請した候補を一覧から取り除く。
   *
   * 【一覧から取り除く理由】サーバー側では deleted_at が設定され、
   * GET /api/self/candidates（filterAndRedactForSelf）が論理削除済みの候補を
   * 返さなくなる。画面のstateも同じ状態に合わせることで、リロード前後で
   * 見た目が変わらないようにする。
   *
   * 【物理削除はしない】このAPIは論理削除までで、データはJOB-08の保持期間
   * （暦日7日）経過後に物理削除される。
   */
  async function requestDeletion(id: number): Promise<boolean> {
    try {
      const res = await fetch(`/api/self/candidates/${id}/delete-request`, { method: "POST" });
      if (!res.ok) {
        console.error("削除申請に失敗しました", res.status);
        return false;
      }
    } catch (e) {
      console.error("削除申請に失敗しました", e);
      return false;
    }
    setCandidates((prev) => prev.filter((c) => c.id !== id));
    return true;
  }

  /** FR-609：本人は自分に関する全データをファイルとしてエクスポートできる */
  function handleExport() {
    const blob = new Blob([JSON.stringify(candidates, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nicecatch-export-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mt-6">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleExport}
          className="rounded py-1 text-sm text-slate-500 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
        >
          全データをエクスポート
        </button>
      </div>

      {candidates.length === 0 ? (
        <EmptyState />
      ) : (
        <ul className="flex flex-col gap-4">
          {candidates.map((candidate) => (
            <CandidateCard
              key={candidate.id}
              candidate={candidate}
              onToggleSelfUse={toggleSelfUse}
              onAddComment={addComment}
              onLoadComments={loadComments}
              onHideFromManager={hideFromManager}
              onUnhideFromManager={unhideFromManager}
              onRequestDeletion={requestDeletion}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
