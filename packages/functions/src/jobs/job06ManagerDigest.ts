/**
 * JOB-06：管理者ダイジェスト通知（中核処理のみ）。
 * 対応：基本設計書 JOB-06節、要件定義書 FR-703
 *
 * 【スコープ】人間判断整理により、今回実装するのは以下の中核処理のみ：
 *   1. 実行日を基準に翌日の1on1予定を取得
 *   2. 対象管理者IDを取得
 *   3. 各managerUserIdについて既存のgetCandidatesForManagerを利用
 *   4. 配下メンバーの未確認候補を取得
 *   5. ダイジェストデータを生成
 *
 * 【意図的に実装していないもの】実際のTeams通知送信（job04DailyNotification.tsと
 * 同じく、送信処理と対象データの組み立てを分離する設計方針を踏襲）。1on1相手ID・
 * 通知文面の生成・登録画面・登録API・編集削除権限は、いずれも別途仕様確定が必要な
 * ため今回のスコープに含めない。
 *
 * 【タイムゾーンについて】新しい仕様を追加しない方針のため、既存のdateUtil.
 * addCalendarDays（UTCベース、JST変換なし）をそのまま利用する。
 */
import { addCalendarDays } from "../lib/dateUtil";
import { getCandidatesForManager } from "../lib/candidateViewService";
import type { CandidateRecord } from "../repositories/candidateRepository";
import {
  bindOrgRelationToConnection,
  type ConnectionScopedOrgRelationRepository,
} from "../repositories/orgRelationRepository";
import type { OneOnOneScheduleRepository } from "../repositories/oneOnOneScheduleRepository";
import type { UserRepository } from "../repositories/userRepository";
import type { NotificationService } from "../lib/notificationService";

export interface ManagerDigest {
  managerUserId: string;
  /**
   * 1on1予定（T_ONE_ON_ONE_SCHEDULE.connection_id）のConnection。
   * managerUserIdと一体で通知対象者を表す。未設定の場合は通知しない
   * （sendManagerDigestNotifications参照）。
   */
  connectionId: string | undefined;
  candidates: CandidateRecord[];
}

export interface Job06Result {
  digests: ManagerDigest[];
}

export async function runJob06ManagerDigest(
  oneOnOneScheduleRepository: OneOnOneScheduleRepository,
  orgRelationRepository: ConnectionScopedOrgRelationRepository,
  allCandidates: readonly CandidateRecord[],
  nowIso: string,
): Promise<Job06Result> {
  // 1. 実行日を基準に翌日の1on1予定を取得（既存のaddCalendarDaysをそのまま利用）
  const tomorrowIso = addCalendarDays(nowIso, 1);
  const tomorrowDate = tomorrowIso.slice(0, 10); // YYYY-MM-DD部分
  const todayDate = nowIso.slice(0, 10);

  // 2. 対象管理者IDを取得
  // 予定のconnection_idと組で取得する（通知履歴・メールアドレス取得のConnection）。
  const managers = await oneOnOneScheduleRepository.findManagersByScheduleDate(tomorrowDate);

  // 3〜5. 各managerUserIdについて、既存のgetCandidatesForManagerで配下メンバーの
  // 未確認候補を取得し、ダイジェストデータを生成する。
  // asOfDate（組織関係の判定基準日）は実行日（今日）とする：1on1予定日ではなく、
  // ManagerViewParams.asOfDateの既存の意味（「いつ時点の組織関係で判定するか」）に
  // 従えば、バッチ実行時点の組織関係を見るのが自然であり、他の既存JOBとも整合する。
  // 候補は管理者と同じConnectionのものに限定する。Connectionが不明な管理者は
  // 候補を集計せず（他Connectionの候補を混ぜない）、送信側で通知対象外とする。
  // 配下メンバーの判定も、予定のConnectionの組織関係だけで行う
  // （Connectionに固定したOrgRelationRepositoryをgetCandidatesForManagerへ渡す）。
  const digests: ManagerDigest[] = [];
  for (const { managerUserId, connectionId } of managers) {
    const candidates = connectionId
      ? await getCandidatesForManager({
          managerUserId,
          asOfDate: todayDate,
          candidates: allCandidates.filter((c) => c.connectionId === connectionId),
          orgRelationRepository: bindOrgRelationToConnection(orgRelationRepository, connectionId),
        })
      : [];
    digests.push({ managerUserId, connectionId, candidates });
  }

  return { digests };
}

/**
 * runJob06ManagerDigestで生成したManagerDigestを、
 * 実際にNotificationService経由でメール送信する。
 *
 * 【既存ロジックへの影響】runJob06ManagerDigest自体（対象管理者特定・ダイジェスト
 * 生成の業務ロジック）は一切変更していない。この関数はその出力（Job06Result）を
 * 受け取り、送信するだけの後続処理として追加した。
 *
 * 【通知単位】1管理者＝1ダイジェスト通知（digests配列の1要素につき1回の
 * NotificationService呼び出し）。
 *
 * 【businessDate/digestDateについて】既存のrunJob06ManagerDigestは、翌日の
 * 1on1予定日（tomorrowDate相当）を基準に対象管理者を特定しているが、Job06Result
 * 自体にはこの日付が含まれていない（既存の型に変更を加えていないため）。
 * このため、本関数はnowIsoから算出した「翌日日付」を、通知の識別キーとなる
 * businessDateとして別途受け取る（呼び出し元が計算し渡す設計とし、既存の
 * runJob06ManagerDigest内部の日付計算ロジックを重複実装しない）。
 *
 * 【メール件名・本文について】既存コードにはメール件名・本文を生成するロジックが
 * 存在しなかった。基本設計書8.2節の通知文言（NT-02）は
 * 「案」であり確定仕様ではないため、ここでは最小限の暫定文面を生成する。
 *
 * 【メールアドレス取得】JOB-06からMicrosoft Graph APIを直接呼び出さない（原則6）。
 * UserRepository.findMailByUserIdでM_USER.mailを取得する。
 */
export interface Job06FailedItem {
  managerUserId: string;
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
}

export interface Job06NotificationResult {
  sentCount: number;
  skippedDuplicateCount: number;
  failedItems: Job06FailedItem[];
}

/**
 * connectionIdの決定：各ダイジェストのconnectionId（1on1予定のconnection_id）を
 * メールアドレス取得→通知履歴まで一貫して使う。固定のConnection IDは使わない。
 * connectionIdが未設定のダイジェストは、Connectionを推測して送信することはせず、
 * reason "connection_id_unknown"としてfailedItemsへ記録する（送信・履歴書き込みとも行わない）。
 */
export async function sendManagerDigestNotifications(
  userRepository: UserRepository,
  notificationService: NotificationService,
  digestResult: Job06Result,
  digestDate: string,
): Promise<Job06NotificationResult> {
  let sentCount = 0;
  let skippedDuplicateCount = 0;
  const failedItems: Job06FailedItem[] = [];

  for (const digest of digestResult.digests) {
    const connectionId = digest.connectionId;
    if (!connectionId) {
      failedItems.push({ managerUserId: digest.managerUserId, reason: "connection_id_unknown" });
      continue;
    }
    try {
      const recipientEmail = await userRepository.findMailByUserId(
        digest.managerUserId,
        connectionId,
      );
      const result = await notificationService.notify({
        connectionId,
        notificationType: "JOB06_MANAGER_DIGEST",
        recipientUserId: digest.managerUserId,
        recipientEmail,
        businessDate: digestDate,
        subject: "明日の1on1に向けて",
        plainText: `明日の1on1が予定されています。確認待ちの内容が${digest.candidates.length}件あります。1on1での対話材料としてご利用ください。`,
        html: `<p>明日の1on1が予定されています。確認待ちの内容が${digest.candidates.length}件あります。</p><p>1on1での対話材料としてご利用ください。</p>`,
      });

      if (result.outcome === "sent") {
        sentCount += 1;
      } else if (result.outcome === "skipped_duplicate") {
        skippedDuplicateCount += 1;
      } else {
        // JOB-04と同じく、result.errorInfo を捨てずに引き継ぐ。
        failedItems.push({
          managerUserId: digest.managerUserId,
          reason: result.reason,
          errorKind: result.errorInfo?.errorKind,
          httpStatus: result.errorInfo?.httpStatus,
          errorCode: result.errorInfo?.errorCode,
          requestId: result.errorInfo?.requestId,
          historyWriteFailed: result.historyWriteFailed,
        });
      }
    } catch (err: unknown) {
      // 既存JOB群（05/07/08）と同じ方針：1管理者の失敗でジョブ全体を止めない。
      failedItems.push({
        managerUserId: digest.managerUserId,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { sentCount, skippedDuplicateCount, failedItems };
}
