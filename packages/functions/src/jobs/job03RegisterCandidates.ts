/**
 * JOB-03：AI分析・候補登録。
 * 対応：基本設計書 4.1節（ジョブ一覧）・4.2節（JOB-03仕様）・5節（AI分析設計）
 *
 * 【AIプロバイダの差し替え】AI分析の実体は AiAnalyzer インターフェースとして外部から注入する。
 * これにより以下を両立している：
 *   - 実環境（Azure OpenAI）が用意できるまでは createStubAnalyzer() で開発・テストを進められる
 *   - 実環境が整ったら createAzureOpenAiAnalyzer() に差し替えるだけでよく、
 *     このファイルのロジック（検証→登録の流れ）は一切変更不要
 *   - テストではモックを注入でき、実APIを呼ばずに異常系まで検証できる
 *
 * 【二重の防御】AIの出力は、Structured Outputs（スキーマ強制）を通っていても
 * 内容の正しさは保証されない。必ず aiOutputValidator.validateAiOutput() を通してから
 * 永続化する（FR-305・FR-308・FR-309）。
 */
import type { CandidateSeed } from "../lib/candidateExtraction";
import { calculateSelfReviewDeadline } from "../lib/dateUtil";
import { validateAiOutput, type RawAiOutput } from "../lib/aiOutputValidator";
import { analyzeCandidate, type AzureOpenAiConfig } from "../lib/azureOpenAiClient";
import {
  analyzeCandidateWithClaude,
  getClaudeApiKeyFromEnv,
  type ClaudeApiConfig,
} from "../lib/claudeApiClient";
import type { CandidateRepository } from "../repositories/candidateRepository";

/** AI分析の実体。スタブ・実API・テスト用モックのいずれもこの形で差し替える */
export interface AiAnalyzer {
  analyze(seed: CandidateSeed): Promise<AiAnalyzerResult>;
}

export type AiAnalyzerResult =
  | { ok: true; output: RawAiOutput; usage?: { inputTokens: number; outputTokens: number } }
  | { ok: false; reason: string };

export interface Job03Params {
  seeds: readonly CandidateSeed[];
  /** T_CANDIDATE等への登録（insertSeed）に渡すConnection ID */
  connectionId: string;
  repository: CandidateRepository;
  detectedAtIso: string;
  /** 本人確認期間の日数。M_SYSTEM_PARAM.self_review_period_daysに対応（既定3。要件定義書FR-606） */
  selfReviewPeriodDays: number;
  /** AI分析の実体。未指定時はスタブを使う（実環境が未整備でも動かせるようにするため） */
  analyzer?: AiAnalyzer;
  /**
   * 1回の実行でAI分析を行う最大件数。コスト暴走を防ぐ安全弁（基本設計書12節）。
   * 上限に達した分は未処理として次回実行に持ち越す。既定150件（4.4節の試算上限）。
   */
  maxAnalysisPerRun?: number;
  /**
   * AI分析の並列度。M_SYSTEM_PARAM.ai_parallelismに対応（既定3。基本設計書9.2節）。
   * Azure OpenAIのTPM/RPM上限を超えるとレート制限（429）が多発してかえって遅くなるため、
   * 際限なく上げないこと。実環境のクォータに応じてPoC-08で調整する。
   */
  parallelism?: number;
}

export interface Job03SkippedItem {
  messageId: string;
  actorUserId: string;
  reason: string;
}

export interface Job03Result {
  candidatesRegistered: number;
  /** FR-106：冪等キーが既存だったため新規登録されなかった件数 */
  duplicatesSkipped: number;
  /** FR-305・FR-308・FR-309：出力検証で不合格となり登録されなかった件数 */
  validationFailed: number;
  /** AI分析の呼び出し自体が失敗した件数（拒否・タイムアウト・APIエラー等） */
  analysisFailed: number;
  /** DB登録が失敗した件数（AI分析は成功していたが永続化できなかったもの） */
  registrationFailed: number;
  /** maxAnalysisPerRunの上限に達して今回処理しなかった件数 */
  skippedByLimit: number;
  /** 不合格・失敗の詳細（ログ記録用。基本設計書4.2節「出力検証」の「破棄・ログ記録」に対応） */
  skippedForValidation: Job03SkippedItem[];
}

const DEFAULT_MAX_ANALYSIS_PER_RUN = 150;
const DEFAULT_PARALLELISM = 3;

/**
 * 【開発・テスト用】実際のAI分析の代わりに機械的な仮の値を返す。
 * 「[AI未接続・仮データ]」で始めることで、実データと誤認されないようにしている。
 * categoriesは統制語彙の「その他」を使う（独自の値だとカテゴリ検証で弾かれるため）。
 */
export function createStubAnalyzer(): AiAnalyzer {
  return {
    async analyze(seed: CandidateSeed): Promise<AiAnalyzerResult> {
      return {
        ok: true,
        output: {
          actionDetail: `[AI未接続・仮データ] ${seed.sourceText.slice(0, 60)}`,
          summary: `[AI未接続・仮データ] ${seed.sourceText.slice(0, 100)}`,
          // evidenceTextだけは接頭辞を付けない。本文実在チェック（第3次PoC指示書6節）に
          // 通す必要があるため、本文の抜粋そのものをそのまま使う。
          // actionDetail/summaryには引き続き「[AI未接続・仮データ]」を付け、
          // スタブであることが分かるようにする（実データとの誤認防止は維持）。
          evidenceText: seed.sourceText.slice(0, 40),
          categories: ["その他"],
          knowledgeCandidate: false,
          suggestedQuestions: [
            "[AI未接続・仮データ] このときの状況についてもう少し聞かせてください",
          ],
        },
      };
    },
  };
}

/**
 * 【本番用】Azure OpenAI Serviceを使ったAI分析。
 * 実環境での動作は未検証（PoC-05で確認すること）。
 */
export function createAzureOpenAiAnalyzer(config: AzureOpenAiConfig): AiAnalyzer {
  return {
    async analyze(seed: CandidateSeed): Promise<AiAnalyzerResult> {
      const result = await analyzeCandidate(config, {
        actorDisplayName: seed.actorDisplayName,
        sourceText: seed.sourceText,
      });
      if (!result.ok) {
        return { ok: false, reason: `[${result.kind}] ${result.reason}` };
      }
      return { ok: true, output: result.output };
    },
  };
}

/**
 * 【第3次PoC】Claude APIを使ったAI分析。
 * NiceCatchのAI分析層がLLMによって実現可能かを検証するための実装。
 * Azure OpenAI版と同じAiAnalyzerインターフェースに従うため、
 * registerCandidates()側のロジックは一切変更していない。
 */
export function createClaudeAnalyzer(config: ClaudeApiConfig): AiAnalyzer {
  return {
    async analyze(seed: CandidateSeed): Promise<AiAnalyzerResult> {
      const result = await analyzeCandidateWithClaude(config, {
        actorDisplayName: seed.actorDisplayName,
        sourceText: seed.sourceText,
      });
      if (!result.ok) {
        return { ok: false, reason: `[${result.kind}] ${result.reason}` };
      }
      return { ok: true, output: result.output, usage: result.usage };
    },
  };
}

/**
 * 環境変数AI_PROVIDERに基づいて、本番で使うAnalyzerを決定する。
 *
 * 現在の許容値は "claude" のみ。未設定・不正値は、スタブへ黙ってフォールバックせず
 * 例外を投げる（仮データが実データとして登録されるのを防ぐフェイルファスト）。
 * エラーメッセージには環境変数名のみを含め、APIキーの値は含めない。
 *
 * 【registerCandidatesの既定値との関係】registerCandidates()のanalyzer既定値
 * （createStubAnalyzer()）は変更していない。この関数は呼び出し側（runJob02）が
 * 本番の経路でのみ明示的に呼び、結果をregisterCandidatesへ渡す。テスト・デモが
 * registerCandidatesを直接呼ぶ場合は、この関数を経由しないため環境変数に依存しない。
 */
export function resolveAnalyzerFromEnv(): AiAnalyzer {
  const provider = process.env.AI_PROVIDER;

  if (provider === "claude") {
    const apiKey = getClaudeApiKeyFromEnv();
    if (!apiKey) {
      throw new Error("環境変数 ANTHROPIC_API_KEY が設定されていません（AI_PROVIDER=claude）。");
    }
    return createClaudeAnalyzer({ apiKey, model: "claude-sonnet-4-6" });
  }

  throw new Error(
    `環境変数 AI_PROVIDER が不正です（許容値：claude）。現在の値: ${provider ?? "(未設定)"}`,
  );
}

/**
 * 上限件数までの候補を、元メッセージ単位で公平に選ぶ。
 *
 * 同一messageId由来の候補が大量にある場合（長大なスレッドなど）、先頭から順に
 * 切り取ると1スレッドで枠を使い切ってしまう。メッセージごとに1件ずつ拾う
 * ラウンドロビン方式にすることで、多くのメッセージから少しずつ候補を拾う。
 *
 * 選ばれなかった分は次回のバッチ実行で処理される（候補の種は毎回メッセージから
 * 再生成され、既に登録済みのものは冪等キーで重複除外されるため、取りこぼしにはならない）。
 */
function selectFairly(seeds: readonly CandidateSeed[], limit: number): CandidateSeed[] {
  if (seeds.length <= limit) return [...seeds];

  const byMessage = new Map<string, CandidateSeed[]>();
  for (const seed of seeds) {
    const list = byMessage.get(seed.messageId);
    if (list) list.push(seed);
    else byMessage.set(seed.messageId, [seed]);
  }

  const groups = [...byMessage.values()];
  const selected: CandidateSeed[] = [];
  let round = 0;
  while (selected.length < limit) {
    let pickedInThisRound = false;
    for (const group of groups) {
      if (selected.length >= limit) break;
      const seed = group[round];
      if (seed) {
        selected.push(seed);
        pickedInThisRound = true;
      }
    }
    if (!pickedInThisRound) break; // すべてのグループを取り切った
    round += 1;
  }
  return selected;
}

export async function registerCandidates(params: Job03Params): Promise<Job03Result> {
  const {
    seeds,
    connectionId,
    repository,
    detectedAtIso,
    selfReviewPeriodDays,
    analyzer = createStubAnalyzer(),
    maxAnalysisPerRun = DEFAULT_MAX_ANALYSIS_PER_RUN,
    parallelism = DEFAULT_PARALLELISM,
  } = params;

  let candidatesRegistered = 0;
  let duplicatesSkipped = 0;
  let analysisFailed = 0;
  let registrationFailed = 0;
  const skippedForValidation: Job03SkippedItem[] = [];

  // コスト暴走を防ぐ安全弁：上限を超える分は今回処理しない。
  // 単純に先頭からslice(0, N)で切ると、大量の返信が付いた1スレッドだけで枠を使い切り、
  // 他のメッセージ由来の候補が永久に処理されない事態が起こりうる（返信500件で実測）。
  // メッセージ単位でラウンドロビンに選び、特定スレッドの独占を防ぐ。
  const targets = selectFairly(seeds, maxAnalysisPerRun);
  const skippedByLimit = seeds.length - targets.length;

  // AI分析はネットワーク待ちが支配的なため並列化する（基本設計書9.2節の並列度に対応）。
  // 一方、DB登録は逐次に保つ。並列化すると同一冪等キーの候補が同時にinsertされた際の
  // 挙動がリポジトリ実装に依存し、重複登録の判定（FR-106）が不安定になるため。
  // AI呼び出し（数秒）に比べDB登録（ミリ秒）は十分速く、逐次でも全体性能に影響しない。
  const batchSize = Math.max(1, parallelism);
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const analyses = await Promise.all(
      batch.map(async (seed) => ({ seed, analysis: await analyzer.analyze(seed) })),
    );

    for (const { seed, analysis } of analyses) {
      if (!analysis.ok) {
        // AI呼び出し自体の失敗（拒否・タイムアウト等）。ジョブ全体は継続する
        analysisFailed += 1;
        // 【一時的な調査用】失敗理由がどこにも出力されないため、messageIdと理由のみ出力する。
        // sourceText（メッセージ本文）は出力しない。原因の特定後、恒久化または削除を検討する。
        console.error(
          `[JOB-03] AI analysis failed: messageId=${seed.messageId}, reason=${analysis.reason}`,
        );
        skippedForValidation.push({
          messageId: seed.messageId,
          actorUserId: seed.actorUserId,
          reason: `[analysis_failed] ${analysis.reason}`,
        });
        continue;
      }

      const validation = validateAiOutput(analysis.output, seed.sourceText);

      if (!validation.valid) {
        // 基本設計書4.2節「出力検証」：不合格は破棄・ログ記録し、ジョブ全体は継続する
        skippedForValidation.push({
          messageId: seed.messageId,
          actorUserId: seed.actorUserId,
          reason: `[${validation.failedCheck}] ${validation.reason}`,
        });
        continue;
      }

      const selfReviewDeadline = calculateSelfReviewDeadline(detectedAtIso, selfReviewPeriodDays);
      try {
        const result = await repository.insertSeed(
          seed,
          validation.output,
          detectedAtIso,
          selfReviewDeadline,
          connectionId,
        );
        if (result.inserted) {
          candidatesRegistered += 1;
        } else {
          duplicatesSkipped += 1;
        }
      } catch (err: unknown) {
        // 基本設計書4.3節：JOB-03は「個別レコードの失敗はスキップ。ジョブ全体の失敗時のみ後続中止」。
        // 1件のDB障害（デッドロック・一時的な接続断等）でジョブ全体を止めると、
        // すでにAI分析を終えた残りの候補もすべて失われ、支払ったAIコストが無駄になる。
        registrationFailed += 1;
        skippedForValidation.push({
          messageId: seed.messageId,
          actorUserId: seed.actorUserId,
          reason: `[registration_failed] ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
  }

  return {
    candidatesRegistered,
    duplicatesSkipped,
    validationFailed: skippedForValidation.length - analysisFailed - registrationFailed,
    analysisFailed,
    registrationFailed,
    skippedByLimit,
    skippedForValidation,
  };
}
