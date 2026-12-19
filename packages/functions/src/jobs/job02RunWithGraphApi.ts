/**
 * JOB-02→JOB-03：実行ラッパー（Graph API接続版）。
 * 対応：基本設計書 4.1節（ジョブ一覧）・4.2節（JOB-02/JOB-03仕様）
 *
 * このファイルはGraph APIへの実際の接続を必要とするため、自動テスト対象外
 * （ネットワークアクセスが必要なため、CIでは実行できない）。
 * 中核ロジックは job02ProcessMessages.ts（抽出）と job03RegisterCandidates.ts（登録。
 * 現状は暫定スタブ）に分離してあり、そちらは自動テストで検証済み。本ファイルはその配線に過ぎない。
 *
 * 本番のAzure Functionsトリガーからは、この関数を呼び出す想定。
 * 呼び出し元は、対象チーム・チャネルの一覧をM_TARGET_CHANNELから取得し、
 * チャネルごとにこの関数を呼び出すループを構成すること（未実装。基本設計書4.1節JOB-01相当）。
 *
 * analyzerが渡されていない場合は、Graph API呼び出しの前に
 * resolveAnalyzerFromEnv()（環境変数AI_PROVIDER）でAnalyzerを決定し、registerCandidatesへ
 * 明示的に渡す。未設定・不正な場合は例外になり、Graph APIは呼ばれない（フェイルファスト）。
 * registerCandidates自体の既定値（スタブ）は変更していないため、テスト・デモが
 * registerCandidatesを直接呼ぶ場合は環境変数に依存しない。
 */
import type { Client } from "@microsoft/microsoft-graph-client";
import type { AccessScopeChecker, FetchPeriod } from "@nicecatch/shared";
import { fetchChannelMessagesWithReplies } from "@nicecatch/shared";
import { extractSeeds } from "./job02ProcessMessages";
import {
  registerCandidates,
  resolveAnalyzerFromEnv,
  type AiAnalyzer,
  type Job03Result,
} from "./job03RegisterCandidates";
import type { GuestUserChecker } from "../lib/guestFilter";
import type { CandidateRepository } from "../repositories/candidateRepository";

export interface RunJob02Params {
  client: Client;
  accessScope: AccessScopeChecker;
  repository: CandidateRepository;
  teamId: string;
  channelId: string;
  /** 候補（CandidateSeed）・T_CANDIDATEへの登録に使うConnection ID */
  connectionId: string;
  selfReviewPeriodDays: number;
  /** FR-107：M_USERのis_guestフラグ等から作成する。JOB-00（マスタ同期。未実装）が
   *  Entra IDと同期したユーザー情報を基に、呼び出し元が用意する想定 */
  guestChecker: GuestUserChecker;
  /**
   * 取得対象期間（JOB-01の取得期間仕様、人間判断により確定）。
   * 省略時は従来通り全件取得する（既存呼び出し元との互換性維持）。
   * JOB-02自体の処理内容（extractSeeds・registerCandidatesの呼び出し）は
   * この引数の有無によって変化しない。単にfetchChannelMessagesWithRepliesへ
   * そのまま伝達するのみ。
   */
  period?: FetchPeriod;
  /**
   * AI分析の実体。未指定の場合はresolveAnalyzerFromEnv()（AI_PROVIDER）で
   * 決定する。指定した場合（テスト等）は環境変数を参照しない。
   */
  analyzer?: AiAnalyzer;
}

export interface RunJob02CombinedResult extends Job03Result {
  messagesProcessed: number;
  repliesProcessed: number;
  piiMaskedCount: number;
  guestExcludedCount: number;
}

/** 現在時刻を返す。テスト時にはprocessMessages/registerCandidates側でdetectedAtIsoを
 *  直接注入するため、この関数自体はテスト対象にしない。 */
function nowIso(): string {
  return new Date().toISOString();
}

export async function runJob02(params: RunJob02Params): Promise<RunJob02CombinedResult> {
  const {
    client,
    accessScope,
    repository,
    teamId,
    channelId,
    connectionId,
    selfReviewPeriodDays,
    guestChecker,
    period,
  } = params;

  // Graph APIを呼ぶ前にAnalyzerを決定する（設定不備ならここで失敗し、
  // Graph APIの呼び出しコストをかけない）。
  const analyzer = params.analyzer ?? resolveAnalyzerFromEnv();

  const messages = await fetchChannelMessagesWithReplies(
    client,
    accessScope,
    teamId,
    channelId,
    undefined,
    period,
  );

  const job02Result = extractSeeds({ messages, teamId, channelId, connectionId, guestChecker });

  const job03Result = await registerCandidates({
    seeds: job02Result.seeds,
    connectionId,
    repository,
    detectedAtIso: nowIso(),
    selfReviewPeriodDays,
    analyzer,
  });

  return {
    messagesProcessed: job02Result.messagesProcessed,
    repliesProcessed: job02Result.repliesProcessed,
    piiMaskedCount: job02Result.piiMaskedCount,
    guestExcludedCount: job02Result.guestExcludedCount,
    ...job03Result,
  };
}
