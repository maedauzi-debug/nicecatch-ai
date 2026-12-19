/**
 * CandidateRecord（Repository内部モデル） → CandidateApiResponse（APIレスポンス）の変換層。
 * 対応：設計判断（Candidateモデル方針B：変換層を設ける）。
 *
 * 【重要】このファイルの唯一の責務は型変換であり、フィルタリング・秘匿処理・
 * 権限判定は一切行わない（それらはvisibilityFilter.ts・candidateViewService.tsの責務）。
 * この変換層は、それらを既に経由した後のCandidateRecordに対して最後に適用すること。
 *
 * 【実データが取得できないフィールドについて】
 * actorIsGuest・positiveWords・reactions・commentsは、現在のCandidateRecordに対応する
 * データ取得経路が存在しないため、CandidateApiResponseには含めない
 *。
 * counterpartsはCandidateCounterpart[]（displayName込み）へは変換せず、
 * 実在するcounterpartUserIds（string[]、IDのみ）をそのまま渡す。
 */
import type { CandidateApiResponse } from "@nicecatch/shared";
import type { CandidateRecord } from "../repositories/candidateRepository";

export function toCandidateApiResponse(record: CandidateRecord): CandidateApiResponse {
  return {
    id: record.candidateId,
    source: "teams",
    teamId: record.teamId,
    channelId: record.channelId,
    messageId: record.messageId,
    parentMessageId: record.parentMessageId,
    signalType: record.signalType as CandidateApiResponse["signalType"],

    actorAadObjectId: record.actorUserId,
    actorDisplayName: record.actorDisplayName,

    counterpartUserIds: record.counterpartUserIds,

    messageDate: record.messageDate,
    detectedAt: record.detectedAt,

    categories: record.categories,
    actionDetail: record.actionDetail,
    summary: record.summary,
    evidenceText: record.evidenceText,

    confidence: record.confidence,
    knowledgeCandidate: record.knowledgeCandidate,

    privacyLevel: "manager_and_self",

    status: record.status,
    selfReviewDeadline: record.selfReviewDeadline,
    selfUseFlag: record.selfUseFlag,

    hideReasonType: record.hideReasonType as CandidateApiResponse["hideReasonType"],
    hideReasonNote: record.hideReasonNote,
    hiddenBy: record.hiddenBy,

    deletedAt: record.deletedAt,
  };
}
