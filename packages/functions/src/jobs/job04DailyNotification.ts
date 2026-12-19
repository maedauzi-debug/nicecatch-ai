/**
 * 本人向け日次通知の集約（FR-606）。
 * 対応：要件定義書 FR-606（改訂：候補ごとではなく日次で1通にまとめる）、基本設計書 8.1節（NT-01）
 *
 * レビューで発見した設計上の教訓：当初は候補が生成されるたびに通知を送る設計だったが、
 * 1日に複数件生成されると同じ人に何通も通知が届く問題があった（Ver.2.1で修正）。
 * この関数は、その修正後の仕様「対象者ごとに1日1通へ集約する」を実装する。
 */
import type { UserRepository } from "../repositories/userRepository";
import type { NotificationService } from "../lib/notificationService";
import { describeEmailSendError } from "../lib/emailService";

export interface NotifiableCandidate {
  candidateId: number;
  actorUserId: string;
  /**
   * 候補自身のT_CANDIDATE.connection_id。M_USERの主キーは
   * (connection_id, user_id)のため、actorUserIdと一体で通知対象者を表す。
   * 未設定（undefined）の候補は、Connectionを推測せず通知しない（runJob04DailyNotification参照）。
   */
  connectionId: string | undefined;
}

export interface DailyNotificationBatch {
  /** 通知対象者のConnection（通知履歴・メールアドレス取得に使う） */
  connectionId: string;
  recipientUserId: string;
  candidateIds: number[];
}

/**
 * 本日生成された候補を対象者（connectionId＋actorUserId）ごとにグルーピングし、
 * 1人につき1件の通知バッチにまとめる。
 *
 * 呼び出し側（JOB-04）は、このバッチ1件につき1回だけ通知を送信すること。
 * 候補の件数分だけ送信するのは誤り（当初の設計ミス。上記コメント参照）。
 *
 * M_USERは(connection_id, user_id)が主キーのため、同じuserIdでも
 * Connectionが異なれば別の対象者として扱う。connectionIdが確定した候補のみを受け取る。
 */
export function groupCandidatesForDailyNotification(
  candidates: readonly (NotifiableCandidate & { connectionId: string })[],
): DailyNotificationBatch[] {
  const grouped = new Map<string, DailyNotificationBatch>();

  for (const candidate of candidates) {
    const key = `${candidate.connectionId}\u0000${candidate.actorUserId}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.candidateIds.push(candidate.candidateId);
    } else {
      grouped.set(key, {
        connectionId: candidate.connectionId,
        recipientUserId: candidate.actorUserId,
        candidateIds: [candidate.candidateId],
      });
    }
  }

  return [...grouped.values()];
}

/**
 * groupCandidatesForDailyNotificationで生成した通知バッチを、
 * 実際にNotificationService経由でメール送信する。
 *
 * 【既存ロジックへの影響】groupCandidatesForDailyNotification自体（グルーピングの
 * 業務ロジック）は一切変更していない。この関数はその出力を受け取り、送信するだけの
 * 後続処理として追加した。
 *
 * 【メール件名・本文について】既存コードにはメール件名・本文を生成するロジックが
 * 存在しなかった。基本設計書8.2節の通知文言（NT-01）は
 * 「案」であり「確定文言はフェーズ3で決定する」と明記されているため、ここでは
 * 確定仕様ではない最小限の文面を暫定的に生成する。正式な文言確定は別途必要。
 *
 * 【メールアドレス取得】JOB-04からMicrosoft Graph APIを直接呼び出さない（原則6）。
 * Phase 2でM_USERへ同期済みのmail属性を、UserRepository.findMailByUserIdで取得する。
 *
 * 【重複判定】NotificationServiceに一元化されており、ここでは独自の重複判定を
 * 行わない（原則5）。
 */
export interface Job04FailedItem {
  recipientUserId: string;
  reason: string;
  /**
   * 原因追跡のための情報。NotificationServiceの戻り値から引き継ぐ。
   * メッセージ本文・宛先メールアドレスは含まない（describeEmailSendError参照）。
   */
  errorKind?: string;
  httpStatus?: number;
  errorCode?: string;
  requestId?: string;
  /** FAILED履歴の記録自体に失敗したか（DBに痕跡が残っていない） */
  historyWriteFailed?: boolean;
  /** この通知バッチが対象としていた候補ID（原因追跡用） */
  candidateIds?: number[];
}

export interface Job04NotificationResult {
  sentCount: number;
  skippedDuplicateCount: number;
  failedItems: Job04FailedItem[];
}

/**
 * connectionIdの決定：各候補自身のconnectionId（T_CANDIDATE.connection_id）を
 * 通知バッチ→メールアドレス取得→通知履歴まで一貫して使う。固定のConnection IDは使わない。
 * connectionIdが未設定の候補は、A/Bいずれかを推測して送信することはせず、
 * reason "connection_id_unknown"としてfailedItemsへ記録する（送信・履歴書き込みとも行わない）。
 */
export async function runJob04DailyNotification(
  userRepository: UserRepository,
  notificationService: NotificationService,
  candidates: readonly NotifiableCandidate[],
  businessDate: string,
): Promise<Job04NotificationResult> {
  const connected: (NotifiableCandidate & { connectionId: string })[] = [];
  const unknownConnectionUserIds = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.connectionId) {
      connected.push({ ...candidate, connectionId: candidate.connectionId });
    } else {
      unknownConnectionUserIds.add(candidate.actorUserId);
    }
  }
  const batches = groupCandidatesForDailyNotification(connected);

  let sentCount = 0;
  let skippedDuplicateCount = 0;
  const failedItems: Job04FailedItem[] = [...unknownConnectionUserIds].map((recipientUserId) => ({
    recipientUserId,
    reason: "connection_id_unknown",
  }));

  for (const batch of batches) {
    try {
      const recipientEmail = await userRepository.findMailByUserId(
        batch.recipientUserId,
        batch.connectionId,
      );
      const result = await notificationService.notify({
        connectionId: batch.connectionId,
        notificationType: "JOB04_DAILY_NOTIFICATION",
        recipientUserId: batch.recipientUserId,
        recipientEmail,
        businessDate,
        subject: "今月のあなたの行動が見つかりました（確認のお願い）",
        plainText: `チームのやり取りの中から、あなたの行動が${batch.candidateIds.length}件見つかりました。内容をご確認ください。`,
        html: `<p>チームのやり取りの中から、あなたの行動が${batch.candidateIds.length}件見つかりました。内容をご確認ください。</p>`,
      });

      if (result.outcome === "sent") {
        sentCount += 1;
      } else if (result.outcome === "skipped_duplicate") {
        skippedDuplicateCount += 1;
      } else {
        // 従来は reason だけを残し result.errorInfo を捨てていた。
        failedItems.push({
          recipientUserId: batch.recipientUserId,
          reason: result.reason,
          errorKind: result.errorInfo?.errorKind,
          httpStatus: result.errorInfo?.httpStatus,
          errorCode: result.errorInfo?.errorCode,
          requestId: result.errorInfo?.requestId,
          historyWriteFailed: result.historyWriteFailed,
          candidateIds: batch.candidateIds,
        });
      }
    } catch (err: unknown) {
      // job05/07/08と同じ方針：1対象者の失敗でジョブ全体を止めない。
      failedItems.push({
        recipientUserId: batch.recipientUserId,
        reason: err instanceof Error ? err.message : String(err),
        // notify()の外側で起きた例外（メールアドレス取得の失敗等）も
        // 同じ形で分類しておく。
        errorKind: describeEmailSendError(err).errorKind,
        httpStatus: describeEmailSendError(err).httpStatus,
        errorCode: describeEmailSendError(err).errorCode,
        candidateIds: batch.candidateIds,
      });
    }
  }

  return { sentCount, skippedDuplicateCount, failedItems };
}
