/**
 * 1on1資料の生成（FR-501・FR-506）。
 * 対応：要件定義書 FR-501, FR-506、基本設計書 10.4節（1on1資料生成画面）
 *
 * 【スコープ判断】FR-505（前月から新たに増えたカテゴリの自動注記）は
 * 要件定義書で「任意」と明記されている。MVPとしての作り込みを最小限にする
 * 方針（過剰な機能追加を避ける）に基づき、今回は対象に含めない。
 * 必須（FR-506：掲載件数の機械的な間引き）のみを実装する。
 *
 * 【出力形式】要件定義書10.4節：MVPはMarkdown・PDFのみ。
 * PDF変換（FR-503）はブラウザの印刷機能等に委ねる想定とし、
 * ここではMarkdown文字列の生成のみを担当する。
 */
import { selectCandidatesForOneOnOne, type SelectableCandidate } from "./oneOnOneSelection";

export interface OneOnOneCandidateInput extends SelectableCandidate {
  actorDisplayName: string;
  summary: string;
  actionDetail: string;
}

export interface OneOnOneDocumentOptions {
  /** 対象者名（1on1の相手） */
  targetName: string;
  /** 資料生成日（ISO 8601）。省略時は呼び出し時点のUTC時刻 */
  generatedAt?: string;
  /** 掲載件数の上限。M_SYSTEM_PARAM.max_candidates_per_1on1に対応（既定5。要件定義書FR-506） */
  maxCount?: number;
}

const DEFAULT_MAX_COUNT = 5;

function formatDateJa(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

/**
 * 採用済み候補（adopted状態）からMarkdown形式の1on1資料を生成する。
 *
 * 掲載順・間引きロジックはselectCandidatesForOneOnOneに委譲する
 * （信頼度やAI判定によるランキングを一切使わない、という設計をここでも維持する）。
 */
export function generateOneOnOneMarkdown(
  candidates: readonly OneOnOneCandidateInput[],
  options: OneOnOneDocumentOptions,
): string {
  const maxCount = options.maxCount ?? DEFAULT_MAX_COUNT;
  const generatedAt = options.generatedAt ?? new Date().toISOString();

  const selected = selectCandidatesForOneOnOne(candidates, maxCount);
  // selectCandidatesForOneOnOneはSelectableCandidateのみ返すため、
  // 表示に必要な追加フィールド（summary等）をID突き合わせで復元する
  const byId = new Map(candidates.map((c) => [c.candidateId, c]));
  const orderedFull = selected
    .map((s) => byId.get(s.candidateId))
    .filter((c): c is OneOnOneCandidateInput => c !== undefined);

  const lines: string[] = [];
  lines.push(`# ${options.targetName}さんとの1on1メモ`);
  lines.push("");
  lines.push(`作成日：${formatDateJa(generatedAt)}`);
  lines.push("");
  lines.push(
    "Teams上のやり取りから見つかった行動です。評価や順位付けを目的としたものではなく、" +
      "対話のきっかけとしてご活用ください。",
  );
  lines.push("");

  if (orderedFull.length === 0) {
    lines.push("今回、掲載できる行動は見つかりませんでした。");
  } else {
    for (const c of orderedFull) {
      lines.push(
        `## ${formatDateJa(c.messageDate)}${c.categories[0] ? `（${c.categories[0]}）` : ""}`,
      );
      lines.push("");
      lines.push(c.summary);
      lines.push("");
    }
  }

  return lines.join("\n");
}
