/**
 * 画面間の簡易ナビゲーション。
 *
 * 以前は「モックデータのみで複数画面を用意している」
 * という前提のコメント・表記だったが、本人・管理者候補一覧とも
 * 実データAPI（GET /api/self/candidates・GET /api/manager/candidates）へ接続
 * 済みのため、実態に合わせて文言を修正した。
 *
 * 【位置づけ】本番では認証済みユーザーのロール（本人／管理者）に応じて
 * 表示する画面が決まる想定だが、現時点では画面レベルのロールベース
 * ルーティング制御までは実装していない（発見、実装は今回のUI改善
 * のスコープ外）。そのため、このナビゲーション自体は暫定的なものである。
 */
import Link from "next/link";

export function SampleModeNav({ current }: { current: "self" | "manager" }) {
  return (
    <nav className="mx-auto flex w-full max-w-3xl items-center justify-between px-4 pt-6 text-xs text-slate-400">
      <Link href="/" className="hover:text-slate-600 hover:underline">
        ← トップに戻る
      </Link>
      <span>
        表示中：{current === "self" ? "本人画面" : "管理者画面"}・
        <Link
          href={current === "self" ? "/manager" : "/self"}
          className="text-indigo-600 hover:underline"
        >
          {current === "self" ? "管理者画面" : "本人画面"}を見る
        </Link>
      </span>
    </nav>
  );
}
