/**
 * 候補の状態を、色だけに頼らないテキストラベルに変換する。
 * 対応：基本設計書 2.3節（状態定義）、7.5節（アクセシビリティ方針：色だけで区別しない）
 *
 * 【文言設計の考え方】本人が最初に目にする情報であり、不安や誤解を与えないことを優先する。
 * 特に残り時間の表示は、単純な日数計算だと「1分後」も「1日」と表示され、実際にはほぼ
 * 猶予がないのに余裕があるように見えてしまう。時間単位まで踏み込んで表示する。
 */
import type { CandidateStatus } from "@nicecatch/shared";

export interface StatusBadgeInfo {
  label: string;
  /** 背景色。ラベルの補助であり、これだけに依存しない（7.5節：色だけで区別しない） */
  colorClass: string;
  /** 補足説明。バッジだけでは伝わらない情報を添える（任意） */
  description?: string;
}

const NEUTRAL = "bg-slate-100 text-slate-700 border border-slate-300";

/**
 * 期限までの残り時間を、人が読んで判断できる表現にする。
 * 「あと0日」のような、猶予があるのか切れたのか分からない表示を避ける。
 */
export function formatRemaining(deadline: string, now: number = Date.now()): string {
  const diffMs = new Date(deadline).getTime() - now;

  if (diffMs <= 0) return "まもなく上司が確認できます";

  const hours = diffMs / (1000 * 60 * 60);
  if (hours < 1) return "あと1時間以内";
  if (hours < 24) return `あと約${Math.floor(hours)}時間`;

  const days = Math.floor(hours / 24);
  return `あと約${days}日`;
}

/**
 * status・selfReviewDeadlineのみに依存する（最小構造型へ緩和。
 * Candidate・CandidateApiResponseの両方を受け付けられるようにするため）。
 */
export function getStatusBadge(
  candidate: { status: CandidateStatus; selfReviewDeadline: string },
  now: number = Date.now(),
): StatusBadgeInfo {
  switch (candidate.status) {
    case "pending_self_review":
      return {
        label: `確認期間中（${formatRemaining(candidate.selfReviewDeadline, now)}）`,
        colorClass: "bg-amber-100 text-amber-900 border border-amber-300",
        description:
          "この内容は、まだ上司には表示されていません。共有したくない場合は「上司に共有しない」を選んでください。",
      };
    case "hidden_by_self":
      return {
        label: "非表示にしました",
        colorClass: NEUTRAL,
        description: "上司には表示されません。いつでも元に戻せます。",
      };
    case "visible_to_manager":
      return {
        label: "上司が確認できます",
        colorClass: "bg-sky-100 text-sky-900 border border-sky-300",
        description: "今からでも非表示にできます。",
      };
    case "adopted":
      return {
        label: "1on1で使われました",
        colorClass: "bg-emerald-100 text-emerald-900 border border-emerald-300",
      };
    case "hidden_by_manager":
      // FR-408により非表示の理由は本人に見せない。理由が分からないまま
      // 「非表示にされた」とだけ伝わると不安を与えるため、
      // 評価とは無関係であることを明示する。
      return {
        label: "1on1の資料には載せない扱いです",
        colorClass: NEUTRAL,
        description:
          "重複や対象外などの理由で、1on1の資料には含めない扱いになっています。評価とは関係ありません。",
      };
    default: {
      // 状態が追加されたのにこのswitchを更新し忘れた場合、
      // ここで型エラーになり実装漏れに気づける（網羅性チェック）。
      const exhaustiveCheck: never = candidate.status;
      void exhaustiveCheck;
      return { label: "状態を確認中", colorClass: NEUTRAL };
    }
  }
}
