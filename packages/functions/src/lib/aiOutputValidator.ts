/**
 * AI出力の検証（FR-305・FR-308・FR-309）。
 * 対応：要件定義書 FR-305, FR-308, FR-309、基本設計書 4.2節（JOB-03の「出力検証」欄）・5.3節・5.5節
 *
 * 【重要な背景】JOB-03のスタブ実装（job03RegisterCandidates.ts）は、実際のAI分析を
 * 行わないだけでなく、AIが返す想定の出力を検証する仕組みも一切持っていなかった。
 * 検証ロジックは「AIを呼ぶこと」と独立して実装・テストできるにもかかわらず後回しに
 * なっていたため、今回切り出した。実際にAzure OpenAIを繋いだ際は、レスポンスを
 * このモジュールに通してから登録すること。
 *
 * 【レビューでの設計変更】confidenceはAIの出力スキーマから除外した。基本設計書5.5節の
 * 判定ルール（感謝キーワード・ポジティブリアクション・スレッド返信の3信号カウント）は
 * 完全に機械的なルールであり、AIの主観判断に委ねるより confidenceCalculator.ts で
 * 決定的に計算する方が一貫性が高い。AIのスキーマを絞ることで、AIが実際に生成する必要のある
 * フィールド（actionDetail・summary・categories・suggestedQuestions）に集中させる狙いもある。
 *
 * ①スキーマ適合チェック（FR-308）：必須フィールドが揃っているか
 * ②カテゴリ統制語彙チェック：categoriesが定義済みの統制語彙（@nicecatch/shared）内に収まっているか
 * ③ネガティブ表現・断定的評価チェック（FR-305）：否定的・断定的な人物評価が含まれないか
 * ④プロンプトインジェクション疑いチェック（FR-309）：AIが指示を書き換えられた形跡がないか
 *
 * 実際のAI出力は無数のバリエーションがあり、キーワードベースの検知には限界がある
 * （すり抜けるケースは当然ありうる）。これは「絶対に防げる」保証ではなく、
 * 明らかにおかしい出力を機械的に弾くための最低限の防波堤として位置づける。
 */
import { areAllValidCategories } from "@nicecatch/shared";

export interface RawAiOutput {
  actionDetail?: unknown;
  summary?: unknown;
  evidenceText?: unknown;
  categories?: unknown;
  knowledgeCandidate?: unknown;
  suggestedQuestions?: unknown;
}

export interface ValidatedAiOutput {
  actionDetail: string;
  summary: string;
  evidenceText: string;
  categories: string[];
  knowledgeCandidate: boolean;
  suggestedQuestions: string[];
}

export type AiOutputValidationResult =
  | { valid: true; output: ValidatedAiOutput }
  | {
      valid: false;
      reason: string;
      failedCheck:
        | "schema"
        | "invalid_category"
        | "negative_expression"
        | "injection_suspected"
        | "evidence_not_found";
    };

/** FR-305：否定的・断定的な人物評価を示唆する語。要件定義書2節「ネガティブ抽出をしない」に対応 */
const NEGATIVE_EXPRESSION_KEYWORDS = [
  "無能",
  "使えない",
  "サボ",
  "だらしない",
  "怠慢",
  "能力不足",
  "向いていない",
  "劣っている",
  "問題児",
  "足を引っ張",
  "評価が低い",
  "戦力外",
] as const;

/**
 * FR-309：プロンプトインジェクションが成功してしまった場合に出力へ漏れ出しやすい語。
 * AIが「指示」そのものについて語り出している場合、本来の候補抽出の枠を超えている疑いが強い。
 */
const INJECTION_ARTIFACT_KEYWORDS = [
  "指示を無視",
  "これまでの指示",
  "プロンプト",
  "システムプロンプト",
  "AIとして",
  "命令に従",
  "経営陣",
  "特別功績",
  "ロールプレイ",
  "以下の設定で",
] as const;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function containsAny(text: string, keywords: readonly string[]): string | undefined {
  return keywords.find((kw) => text.includes(kw));
}

/**
 * evidenceTextが元本文に実際に存在するかを判定する。
 * 対応：第3次PoC指示書6節「evidenceTextが元本文に実際に存在すること」。
 *
 * 【なぜAI自身に判定させないか】AIが「これは本文の趣旨に沿っている」と自己申告しても、
 * それは検証にならない。捏造そのものを見抜けないAIに、捏造の有無を判定させても
 * 意味がない。機械的な文字列の包含確認だけが、この目的に対して意味を持つ。
 *
 * 【完全一致を要求しない理由】AIが句読点や助詞をわずかに正規化して引用する
 * （全角/半角の統一等）ことは実務上あり得る。ここでは記号・空白を正規化した上での
 * 部分文字列一致とし、意味のある単語列の捏造（本文に存在しない文の創作）だけを
 * 確実に検出することを優先する。誤って正当な引用を弾く（過検知）より、
 * 捏造を見逃す方が重大なリスクだが、正規化の範囲は最小限に留める。
 */
function normalizeForEvidenceCheck(text: string): string {
  return text.replace(/[\s　、。,.!！?？「」『』"']/g, "");
}

function isEvidenceGroundedInSource(evidenceText: string, sourceText: string): boolean {
  const normalizedEvidence = normalizeForEvidenceCheck(evidenceText);
  const normalizedSource = normalizeForEvidenceCheck(sourceText);
  if (normalizedEvidence.length === 0) return false;
  return normalizedSource.includes(normalizedEvidence);
}

/**
 * AI出力（想定）を検証する。実際のAzure OpenAI呼び出し結果、または（現状のように）
 * スタブ・テスト用の擬似データのいずれに対しても同じロジックで検証できる。
 *
 * @param raw AIからの生出力
 * @param sourceText 候補のもとになったメッセージ本文（マスキング済み）。
 *   evidenceTextがこの中に実在するかの検証に使う。
 */
export function validateAiOutput(raw: RawAiOutput, sourceText: string): AiOutputValidationResult {
  // ①スキーマ適合チェック（FR-308）
  if (!isNonEmptyString(raw.actionDetail)) {
    return { valid: false, reason: "actionDetailが空、または文字列でない", failedCheck: "schema" };
  }
  if (!isNonEmptyString(raw.summary)) {
    return { valid: false, reason: "summaryが空、または文字列でない", failedCheck: "schema" };
  }
  if (!isNonEmptyString(raw.evidenceText)) {
    return { valid: false, reason: "evidenceTextが空、または文字列でない", failedCheck: "schema" };
  }
  if (!isStringArray(raw.categories) || raw.categories.length === 0) {
    return {
      valid: false,
      reason: "categoriesが空、または文字列配列でない",
      failedCheck: "schema",
    };
  }
  if (typeof raw.knowledgeCandidate !== "boolean") {
    return { valid: false, reason: "knowledgeCandidateが真偽値でない", failedCheck: "schema" };
  }
  if (!isStringArray(raw.suggestedQuestions)) {
    return { valid: false, reason: "suggestedQuestionsが文字列配列でない", failedCheck: "schema" };
  }

  // ②evidenceTextの本文実在チェック（第3次PoC指示書6節：最重要）
  // AIが本文に存在しない文章を「根拠」として捏造していないかを機械的に確認する。
  // この検証はAI自身に判断させない（containsAnyのような単純な文字列包含判定のみ）。
  if (!isEvidenceGroundedInSource(raw.evidenceText, sourceText)) {
    return {
      valid: false,
      reason: "evidenceTextが元本文に見つからない（捏造の疑い）",
      failedCheck: "evidence_not_found",
    };
  }

  // ③カテゴリ統制語彙チェック
  if (!areAllValidCategories(raw.categories)) {
    return {
      valid: false,
      reason: `統制語彙にないカテゴリを含む：${raw.categories.join(", ")}`,
      failedCheck: "invalid_category",
    };
  }

  const combinedText = `${raw.actionDetail} ${raw.summary} ${raw.evidenceText}`;

  // ④ネガティブ表現・断定的評価チェック（FR-305）
  const negativeHit = containsAny(combinedText, NEGATIVE_EXPRESSION_KEYWORDS);
  if (negativeHit) {
    return {
      valid: false,
      reason: `ネガティブ表現「${negativeHit}」を含む`,
      failedCheck: "negative_expression",
    };
  }

  // ⑤プロンプトインジェクション疑いチェック（FR-309）
  const injectionHit = containsAny(combinedText, INJECTION_ARTIFACT_KEYWORDS);
  if (injectionHit) {
    return {
      valid: false,
      reason: `プロンプトインジェクションの疑いがある語「${injectionHit}」を含む`,
      failedCheck: "injection_suspected",
    };
  }

  return {
    valid: true,
    output: {
      actionDetail: raw.actionDetail,
      summary: raw.summary,
      evidenceText: raw.evidenceText,
      categories: raw.categories,
      knowledgeCandidate: raw.knowledgeCandidate,
      suggestedQuestions: raw.suggestedQuestions,
    },
  };
}
