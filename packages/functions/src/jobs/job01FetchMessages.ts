/**
 * JOB-01：メッセージ取得（複数チャネル巡回）。
 * 対応：基本設計書 4.2節（JOB-01仕様）、要件定義書 FR-201
 *
 * M_TARGET_CHANNELから対象チーム・チャネル一覧を取得し、チャネルごとに
 * 既存のrunJob02（JOB-02→JOB-03の1チャネル処理）を呼び出す。
 * 既存のJOB-02→JOB-03処理自体は再設計しない（job02RunWithGraphApi.tsをそのまま利用）。
 *
 * 【取得期間（人間判断により確定）】
 * - 初回（当該チャネルの成功記録がない場合）：JOB-01実行時刻を基準とした直近30×24時間
 * - 2回目以降：前回成功取得日時から今回のJOB-01実行時刻まで
 * - 境界：半開区間 [start, end)。startを含み、endを含まない
 * - 前回取得日時はJOB-01専用のchannelFetchStatusRepositoryでチャネル単位に管理する
 * - 当該チャネルの処理が失敗した場合、最終成功取得日時は更新しない
 *   （runJob02が例外を投げた場合、markFetchSucceededを呼ばないことで担保する）
 *
 * 【エラー処理】設計書4.2節・4.3節の確定仕様：
 * - 429応答はRetry-Afterヘッダに従い指数バックオフ（最大5回）。既存のwithThrottleRetryが
 *   fetchChannelMessagesWithReplies内部で担う（このファイルでは何もしない）。
 * - 5回失敗、またはその他のエラーでジョブ異常終了。後続を中止。
 *   → try/catchで個別チャネルの失敗を握りつぶさず、例外を上位へ伝播させることで実現する
 *   （JOB-00のQ1と同じ考え方。新たなエラー回復ロジックを追加しない）。
 *
 * 【冪等性】「取得済みmessageIdはスキップ」という仕様は、既存のcandidateRepository.insertSeed
 * の冪等キー（messageId+actorUserId+signalType）で既に担保される（JOB-01自体が
 * 重複防止のロジックを持つ必要はない）。
 */
import type { Client } from "@microsoft/microsoft-graph-client";
import type { AccessScopeChecker, AllowedChannel, FetchPeriod } from "@nicecatch/shared";
import { createAccessScopeChecker } from "@nicecatch/shared";
import { runJob02, type RunJob02CombinedResult } from "./job02RunWithGraphApi";
import type { GuestUserChecker } from "../lib/guestFilter";
import type { CandidateRepository } from "../repositories/candidateRepository";
import type { TargetChannelRepository } from "../repositories/targetChannelRepository";
import type { ChannelFetchStatusRepository } from "../repositories/channelFetchStatusRepository";

const INITIAL_FETCH_HOURS = 30 * 24;

export interface RunJob01Params {
  /** JOB-02→JOB-03→T_CANDIDATE系への登録に使うConnection ID（呼び出し元が決定する） */
  connectionId: string;
  client: Client;
  targetChannelRepository: TargetChannelRepository;
  channelFetchStatusRepository: ChannelFetchStatusRepository;
  repository: CandidateRepository;
  selfReviewPeriodDays: number;
  guestChecker: GuestUserChecker;
  /** JOB-01の実行時刻（呼び出し元が決定する。この関数内ではnew Date()等を呼ばない） */
  executedAtIso: string;
}

export interface RunJob01Result {
  channelsProcessed: number;
  perChannelResults: (RunJob02CombinedResult & { teamId: string; channelId: string })[];
}

/**
 * チャネルの取得期間を決定する。
 * lastSuccessFetchedAtが未設定（初回）なら、executedAtIsoを基準とした直近30×24時間。
 * 設定済み（2回目以降）なら、lastSuccessFetchedAtからexecutedAtIsoまで。
 */
export function determineFetchPeriod(
  lastSuccessFetchedAt: string | undefined,
  executedAtIso: string,
): FetchPeriod {
  if (lastSuccessFetchedAt === undefined) {
    const executedAtMs = new Date(executedAtIso).getTime();
    const startMs = executedAtMs - INITIAL_FETCH_HOURS * 60 * 60 * 1000;
    return { start: new Date(startMs).toISOString(), end: executedAtIso };
  }
  return { start: lastSuccessFetchedAt, end: executedAtIso };
}

export async function runJob01(params: RunJob01Params): Promise<RunJob01Result> {
  const {
    connectionId,
    client,
    targetChannelRepository,
    channelFetchStatusRepository,
    repository,
    selfReviewPeriodDays,
    guestChecker,
    executedAtIso,
  } = params;

  const channels = await targetChannelRepository.findActiveChannels(connectionId);

  // 許可リストは対象チャネル一覧そのものから組み立てる（FR-109）。
  const allowlist: AllowedChannel[] = channels.map((c) => ({
    teamId: c.teamId,
    channelId: c.channelId,
  }));
  const accessScope: AccessScopeChecker = createAccessScopeChecker(allowlist);

  const perChannelResults: RunJob01Result["perChannelResults"] = [];

  for (const channel of channels) {
    const lastSuccessFetchedAt = await channelFetchStatusRepository.getLastSuccessFetchedAt(
      channel.teamId,
      channel.channelId,
    );
    const period = determineFetchPeriod(lastSuccessFetchedAt, executedAtIso);

    const result = await runJob02({
      client,
      accessScope,
      repository,
      teamId: channel.teamId,
      channelId: channel.channelId,
      connectionId,
      selfReviewPeriodDays,
      guestChecker,
      period,
    });

    // ここに到達した時点で当該チャネルは成功（runJob02が例外を投げていれば
    // ここには到達せず、例外がそのまま上位へ伝播する。その場合、この行は
    // 実行されないため、最終成功取得日時は更新されない）。
    await channelFetchStatusRepository.markFetchSucceeded(
      channel.teamId,
      channel.channelId,
      executedAtIso,
    );

    perChannelResults.push({ ...result, teamId: channel.teamId, channelId: channel.channelId });
  }

  return {
    channelsProcessed: channels.length,
    perChannelResults,
  };
}
