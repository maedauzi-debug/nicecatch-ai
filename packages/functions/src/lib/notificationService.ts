/**
 * 通知受け渡し層。
 * 対応：JOB-04/JOB-06から共通利用する通知要求の受け口。
 *
 * 【責務】通知要求を受け取り、重複履歴の確認→EmailServiceへの送信委譲→
 * T_NOTIFICATION_HISTORYへの履歴記録、を行う。JOB-04/JOB-06固有のロジック
 * （対象者決定・failedItems記録）は一切含まない。
 *
 * 【EmailServiceとの責務分離】EmailServiceはメール送信のみを担当し、
 * T_NOTIFICATION_HISTORY操作・重複判定・notificationType判定は一切行わない
 *。EmailServiceは今回変更していない。
 *
 * 【T_BATCH_LOGとの関係】既存のT_BATCH_LOG（バッチ実行・通知送信ログ）は
 * 変更せず、書き込みも行わない。役割の異なる別テーブルとして扱う
 *。
 *
 * 【送信と履歴登録の順序（設計判断）】Email送信→成功時にSENT履歴を記録、
 * という順序を採用する。理由：先に履歴をINSERTしてから送信する設計だと、
 * INSERT成功後・送信前にプロセスが異常終了した場合、「履歴はあるが実際には
 * 送信されていない」状態になり、次回実行時に重複履歴として扱われて
 * 二度と送信されなくなる（At-least-onceという保証レベルの目的に反する）。
 * 逆に、送信を先に行う設計であれば、送信成功後・履歴記録前に異常終了しても、
 * 次回実行時に重複送信されるだけで済み（At-least-oneの定義と整合する）、
 * 送信漏れよりも重複を許容する方が安全という判断による。
 *
 * 【重要】DBのUNIQUE制約（UQ_NOTIFICATION_HISTORY）を、事前の重複確認
 * （existsByBusinessKey）だけでは防げない並行実行時の競合に対する最終防衛線
 * として利用する。Exactly Once配信を保証するものではない
 * （At-least-onceを前提とした設計）。
 *
 * 【statusの意味】"SENT"はACS Email送信APIの処理結果が成功したことを意味し、
 * 受信者のメールボックスへの到達を保証しない。"FAILED"は送信処理自体が
 * 失敗したことを意味する。
 */
import { EmailService, describeEmailSendError, type EmailSendErrorInfo } from "./emailService";
import type { NotificationHistoryRepository } from "../repositories/notificationHistoryRepository";

export interface NotificationRequest {
  /** T_NOTIFICATION_HISTORY.connection_idへ保存する接続ID */
  connectionId: string;
  notificationType: string;
  recipientUserId: string;
  recipientEmail: string | null;
  /** YYYY-MM-DD形式 */
  businessDate: string;
  subject: string;
  plainText: string;
  html: string;
}

/**
 * 通知の結果。reasonの3値とDBスキーマは変更していない。
 * 原因追跡のための情報を、別フィールドとして追加している。
 */
export type NotificationResult =
  | {
      outcome: "sent";
      /**
       * ACSの操作ID（秘密情報ではない）。配信状況や受信確認との照合に使う。
       * 履歴記録の競合で送信済み扱いにした場合など、取得できない経路ではundefined。
       */
      operationId?: string;
    }
  | { outcome: "skipped_duplicate" }
  | {
      outcome: "failed";
      reason: "invalid_email" | "email_service_error" | "history_write_error";
      error?: unknown;
      /**
       * 失敗の種別・HTTPステータス・エラーコード・リクエストID。
       * メッセージ本文・宛先メールアドレスは含まない（describeEmailSendError参照）。
       * reason="email_service_error" のときに設定される。
       */
      errorInfo?: EmailSendErrorInfo;
      /**
       * FAILED履歴の記録自体に失敗したか。従来は空のcatchで握りつぶしていた
       *。trueの場合、DBに失敗の痕跡が残っていない。
       */
      historyWriteFailed?: boolean;
    };

export class NotificationService {
  constructor(
    private emailService: EmailService,
    private historyRepository: NotificationHistoryRepository,
  ) {}

  async notify(request: NotificationRequest): Promise<NotificationResult> {
    // 1. 入力妥当性確認：recipientEmailがNULL/空文字なら送信しない
    if (!request.recipientEmail || request.recipientEmail.trim() === "") {
      return { outcome: "failed", reason: "invalid_email" };
    }

    // 2. 重複履歴確認（事前チェック。並行実行時の完全な防止はDB一意制約に委ねる）
    const alreadySent = await this.historyRepository.existsByBusinessKey(
      request.notificationType,
      request.recipientUserId,
      request.businessDate,
    );
    if (alreadySent) {
      return { outcome: "skipped_duplicate" };
    }

    // 3. EmailService呼び出し（先に送信する。理由は上記コメント参照）
    let sentAtIso: string;
    /** ACSの操作ID（成功時のみ設定） */
    let operationId: string | undefined;
    /** FAILED履歴の記録自体に失敗したか */
    let historyWriteFailed = false;
    try {
      const sendResult = await this.emailService.send({
        recipient: request.recipientEmail,
        subject: request.subject,
        plainTextBody: request.plainText,
        htmlBody: request.html,
      });
      // ACSの操作IDを保持する（従来は戻り値ごと捨てていた）。
      // EmailService.sendはstatus="Succeeded"以外では例外を投げるため、
      // ここへ到達した時点で送信処理は成功している。
      operationId = sendResult.id;
      sentAtIso = new Date().toISOString();
    } catch (err) {
      // 送信失敗時もFAILED履歴を記録する（エラーは握りつぶさず呼び出し元へ返す）。
      try {
        await this.historyRepository.insertHistory(
          {
            notificationType: request.notificationType,
            recipientUserId: request.recipientUserId,
            businessDate: request.businessDate,
            status: "FAILED",
            sentAt: new Date().toISOString(),
          },
          request.connectionId,
        );
      } catch {
        // 従来はここで握りつぶしていた。例外を投げると元の送信エラーを
        // 失うため投げないが、「失敗の痕跡がDBに残っていない」ことを呼び出し元へ
        // 伝えるためフラグで表現する。
        historyWriteFailed = true;
      }
      return {
        outcome: "failed",
        reason: "email_service_error",
        error: err,
        errorInfo: describeEmailSendError(err),
        historyWriteFailed,
      };
    }

    // 4. T_NOTIFICATION_HISTORYへの履歴記録（SENT）
    try {
      const inserted = await this.historyRepository.insertHistory(
        {
          notificationType: request.notificationType,
          recipientUserId: request.recipientUserId,
          businessDate: request.businessDate,
          status: "SENT",
          sentAt: sentAtIso,
        },
        request.connectionId,
      );
      if (!inserted) {
        // 事前チェックをすり抜けた並行実行競合（DB一意制約違反）。
        // メールは既に送信済みのため、呼び出し元には成功として扱わせる
        // （重複送信自体は既に発生してしまっているが、これ以上の対処はできない。
        // At-least-onceの範囲内の挙動として許容する）。
        return { outcome: "sent", operationId };
      }
      return { outcome: "sent", operationId };
    } catch (err) {
      // 履歴記録の失敗を握りつぶさない。
      return { outcome: "failed", reason: "history_write_error", error: err };
    }
  }
}
