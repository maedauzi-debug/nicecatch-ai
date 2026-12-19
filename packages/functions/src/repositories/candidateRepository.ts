/**
 * 候補（candidate）の永続化インターフェース。
 * 対応：基本設計書 6.2節（T_CANDIDATE）・4.2節（JOB-02/JOB-03の境界）・5.5節（信頼度判定）
 *
 * 本番実装（Azure SQL接続）は未着手。ここではインターフェースと、
 * テスト・ローカル動作確認用のインメモリ実装のみを提供する。
 *
 * 【重要な設計原則①】T_CANDIDATE（候補）は、AI分析（JOB-03）が成功して初めて作られる。
 * JOB-02（前処理・候補抽出）はW_CANDIDATE_SEED相当の中間データ（CandidateSeed）を
 * 生成するだけで、DBへの永続化は行わない（基本設計書4.1節のジョブ一覧参照）。
 * これは実装当初に混同していた点で、AI分析を経ずにactionDetail等が空欄のまま
 * 「本人確認中」の候補が作られてしまう不具合につながっていた（レビューで発見・修正）。
 * insertSeedがCandidateEnrichment（AI分析結果）を必須引数にしているのはこのため。
 *
 * 【重要な設計原則②】confidence（信頼度）はAIに生成させず、この層でconfidenceCalculator.ts
 * （基本設計書5.5節の3信号カウントルール）を使って機械的に算出する。CandidateEnrichment
 * （AIの担当範囲）にconfidenceを含めていないのはこのため（レビューで決定）。
 */
import sql from "mssql";
import type { CandidateSeed } from "../lib/candidateExtraction";
import { calculateConfidence, type Confidence } from "../lib/confidenceCalculator";
import {
  filterForManager,
  type CandidateStatus,
  type VisibilityCandidate,
} from "../lib/visibilityFilter";

/**
 * 論理削除の理由。SQL側のCHECK制約と同じ値域にする。
 *   'terminated_user' … JOB-07による退職者の論理削除（FR-608）。保持期間30日
 *   'self_request'    … 本人による削除申請（FR-604）。保持期間は暦日7日
 */
export type CandidateDeletedReason = "terminated_user" | "self_request";

export interface CandidateRecord extends VisibilityCandidate {
  candidateId: number;
  teamId: string;
  channelId: string;
  messageId: string;
  /**
   * スレッドの親（ルート）メッセージID。
   * SQL側のT_CANDIDATE.parent_message_id（NVARCHAR(200) NULL）に対応する。
   * 既存の候補はNULLのままであり、
   * 推測値で補完しない。既存のNULL許容列と同じ規約でoptionalとして表現する。
   */
  parentMessageId?: string;
  signalType: string;
  actorDisplayName: string;
  counterpartUserIds: string[];
  messageDate: string;
  detectedAt: string;
  selfReviewDeadline: string;
  sourceText: string;
  actionDetail: string;
  summary: string;
  /** 根拠となる抜粋（最小限）。基本設計書6.2節・SQLスキーマ evidence_text に対応 */
  evidenceText: string;
  categories: string[];
  confidence: Confidence;
  knowledgeCandidate: boolean;
  /** 1on1で聞くとよい質問（基本設計書5.3節）。管理者への最大の価値提供ポイントの1つ */
  suggestedQuestions: string[];
  /**
   * 本人が「振り返りに使う」を設定したか（要件定義書FR-602）。
   * SQL側のT_CANDIDATE.self_use_flag（BIT NOT NULL DEFAULT 0）に対応する。
   * 新規作成時はSQLの既定値と同じくfalseとする。
   */
  selfUseFlag: boolean;
  /**
   * 論理削除日時（基本設計書：付録A No.12・deletedAtのTypeScript表現の決定事項に対応）。
   * SQL側のT_CANDIDATE.deleted_at（DATETIME2 NULL）に対応する。
   * 既存のNULL許容列（hideReasonType・hideReasonNote・hiddenBy）と同じ規約に従い、
   * optionalフィールドとして表現する（`| null`ではない）。
   * 【スコープ注記】このフィールドの追加は型定義のみを対象とする。これを設定する
   * ロジック（論理削除処理）・参照するロジック（物理削除処理等）は今回の対象外であり、
   * 別途の実装工程で扱う。
   */
  deletedAt?: string;
  /**
   * 論理削除の理由。
   * SQL側のT_CANDIDATE.deleted_reason（NVARCHAR(20) NULL、CHECK制約
   * CK_CANDIDATE_DELETED_REASONで 'terminated_user' / 'self_request' / NULL に限定）に対応する。
   * JOB-08の保持期間がこの値で分岐する（self_request = 暦日7日 / terminated_user = 30日 /
   * NULL = 既存仕様の30日）。この列の追加以前に作成された既存行はNULLであり、
   * 推測で埋めない。
   */
  deletedReason?: CandidateDeletedReason;
  /**
   * T_CANDIDATE.connection_id。JOB-04の通知履歴（T_NOTIFICATION_HISTORY）へ、
   * 候補自身のConnectionを伝播させるために保持する。FK_CANDIDATE_ACTOR
   * （connection_id, actor_user_id → M_USER）により、actorUserIdとの組み合わせは
   * M_USERに実在する。Azure SQL実装・InMemory実装のinsertSeed経由では常に設定される。
   * 未設定の場合（テスト用に直接組み立てたレコード等）、呼び出し側はConnectionを
   * 推測せず、通知対象外として扱うこと。
   */
  connectionId?: string;
}

/**
 * JOB-03（AI分析）が生成する内容。基本設計書4.2節のとおり、T_CANDIDATEへの登録（insertSeed）は
 * これが揃って初めて行う。confidenceは含まない（上記「重要な設計原則②」参照）。
 */
export interface CandidateEnrichment {
  actionDetail: string;
  summary: string;
  evidenceText: string;
  categories: string[];
  knowledgeCandidate: boolean;
  suggestedQuestions: string[];
}

export interface InsertResult {
  candidateId: number;
  /** false の場合、冪等キー（messageId+actorUserId+signalType）が既に存在し、新規挿入されなかった（FR-106） */
  inserted: boolean;
}

export interface CandidateRepository {
  /**
   * FR-106：冪等キーが重複する場合は新規挿入せず、既存レコードのIDを返す。
   * enrichmentはJOB-03（AI分析）の結果。これが揃わないとレコード自体を作らない
   * （＝AI分析前の空の候補が本人に見えることを防ぐ）。confidenceはseedの信号から
   * この関数の内部で算出するため、呼び出し側が別途計算・渡す必要はない。
   *
   * 【本番実装（Azure SQL）での必須要件】
   * 「存在チェック→なければINSERT」を2つのクエリに分けて実装してはならない。
   * バッチのタイマー重複起動や並列処理により、2つの実行が同時にチェックを通過し、
   * 同一の冪等キーで二重登録される競合状態が起こりうる（実DBのネットワーク往復の間に
   * 別実行が割り込むため、アプリケーション側のチェックだけでは防げない）。
   * 必ず以下のいずれかで、DBに原子性を担保させること：
   *   - MERGE文（またはINSERT ... WHERE NOT EXISTS）で1クエリにまとめる
   *   - INSERTを実行し、UNIQUE制約違反（SQL Serverのエラー番号2627/2601）を捕捉して
   *     inserted: false を返す
   * UQ_CANDIDATE_IDEMPOTENCY（infra/sql/001_init_schema.sql）はこの最後の砦であり、
   * 制約違反を握りつぶす実装にすると重複が表面化しないまま蓄積する。
   */
  insertSeed(
    seed: CandidateSeed,
    enrichment: CandidateEnrichment,
    detectedAt: string,
    selfReviewDeadline: string,
    /** T_CANDIDATE・T_CANDIDATE_COUNTERPARTのconnection_id（NOT NULL）へ書き込む値 */
    connectionId: string,
  ): Promise<InsertResult>;
  findById(candidateId: number): Promise<CandidateRecord | undefined>;
  findAll(): Promise<CandidateRecord[]>;
  updateStatus(candidateId: number, status: CandidateStatus): Promise<void>;
  /** JOB-05：確認期間が過ぎたpending_self_reviewの候補を返す */
  findPendingSelfReviewPastDeadline(nowIso: string): Promise<CandidateRecord[]>;

  /**
   * 管理者向け：hidden_by_selfを除外した状態で候補を取得する。
   * 対応：基本設計書10.4節「hidden_by_selfの候補は、管理者向けクエリのWHERE句で除外し、
   * 件数集計からも除く」。
   *
   * 判定ロジックはvisibilityFilter.tsのfilterForManagerをそのまま使う（二重実装しない）。
   * 呼び出し側は事前にmanagedUserIds（配下メンバーのuserId一覧。組織上下関係マスタ経由で
   * 解決したもの）を用意すること。この関数自体は組織関係の解決を行わない
   * （candidateViewService.getCandidatesForManagerが担う責務であり、ここでは扱わない）。
   */
  findVisibleToManager(managedUserIds: readonly string[]): Promise<CandidateRecord[]>;

  /**
   * 本人向け：指定した投稿者（actor）の候補を、ステータスによる除外なしで全件返す。
   * 対応：要件定義書FR-606（確認期間中の候補も含め、本人は自分の候補を常に閲覧できる）、
   * 基本設計書10.3節（「自分の候補の閲覧」「確認期間中の候補の閲覧」
   * 「本人が非表示にした候補の閲覧」がいずれも本人=○）。
   *
   * findVisibleToManagerとは対照的に、この関数はstatusによる絞り込みを一切行わない
   * （pending_self_review・hidden_by_selfを含め、actor自身の候補は常にここで返る）。
   */
  findByActorUserId(actorUserId: string): Promise<CandidateRecord[]>;

  /**
   * 管理者による非表示（FR-403・FR-404）。status・hideReasonType・hideReasonNote・
   * hiddenByの複数フィールドを単一の操作として更新する。
   *
   * 【既存updateStatusを拡張せず新規メソッドとした理由】updateStatusはstatusのみを
   * 更新する単純な操作として、JOB-05等の既存呼び出し元で使われている。非表示は
   * 複数フィールドの同時更新が必要なため、シグネチャを拡張すると既存呼び出し元
   * （statusのみを渡す形）との一貫性が崩れる。目的別に新規メソッドを追加する
   * （findVisibleToManager・findByActorUserIdと同じ）既存パターンを踏襲した。
   *
   * 対象候補が存在しない場合はエラーを投げる（updateStatusと同じ既存の挙動）。
   */
  hideByManager(
    candidateId: number,
    hideReasonType: NonNullable<CandidateRecord["hideReasonType"]>,
    hideReasonNote?: string,
  ): Promise<void>;

  /**
   * JOB-07：退職者検知・削除（人間判断により確定）。
   * actorUserIdが一致し、かつまだ論理削除されていない（deletedAt未設定）候補を
   * 論理削除する（deletedAtへdeletedAtIsoを設定する）。
   *
   * 【確定仕様】statusは変更しない（人間決定）。deleted_at IS NULLの候補のみを
   * 対象とする（既にdeletedAtが設定済みの候補は対象から除外する、人間決定）。
   *
   * 【既存パターンとの一貫性】hideByManagerと同様、対象候補が存在しない場合は
   * エラーを投げる。
   */
  softDeleteByActorUserId(actorUserId: string, deletedAtIso: string): Promise<number[]>;

  /**
   * JOB-08経路①（人間判断により確定）。
   * message_dateがbeforeIso以前、かつdeletedAt未設定の候補を物理削除する。
   * statusは変更しない（そもそも行自体を削除するため、変更対象が残らない）。
   * T_CANDIDATEのみをDELETEし、T_CANDIDATE_COMMENT・T_CANDIDATE_COUNTERPART・
   * T_CANDIDATE_REACTIONは既存のON DELETE CASCADE制約によりDB側で自動削除される
   *。
   * 戻り値は物理削除したcandidateIdの配列。
   */
  deleteByMessageDateBefore(beforeIso: string): Promise<number[]>;

  /**
   * JOB-08経路③（人間判断により確定）。
   * JOB-07が設定したdeletedAtがbeforeIso以前の候補を物理削除する。
   * 経路①と同様、T_CANDIDATEのみをDELETEし、関連テーブルはCASCADEに委ねる。
   */
  deleteByDeletedAtBefore(beforeIso: string): Promise<number[]>;
  /**
   * 本人削除申請（deleted_reason = 'self_request'）の行のうち、
   * deleted_atが指定時刻以前のものを物理削除する。JOB-08の経路②。
   * 保持期間が退職者削除（30日）と異なるため、deleteByDeletedAtBeforeとは別メソッドにする
   * （既存メソッドのシグネチャを変えず、既存の呼び出し・テストを壊さないため）。
   */
  deleteSelfRequestedBefore(beforeIso: string): Promise<number[]>;
}

/**
 * Connection境界付きの候補Repository（Web用）。
 *
 * CandidateRepositoryのうちWebが使う5メソッドについて、connectionIdを必須の第1引数とした
 * インターフェース。実装（Web側：Kysely）は、すべての検索・更新をT_CANDIDATE.connection_id
 * （およびT_CANDIDATE_COUNTERPART.connection_id）で絞り込むこと。connectionIdは、サーバー側で
 * 解決した値（Web Track B-1/B-2のConnectionコンテキスト）だけを渡すこと。
 *
 * 【既存のCandidateRepositoryを変更しない理由】既存インターフェースのメソッドへ引数を追加すると、
 * 既存の2実装（InMemory・Azure SQL）、JOB-04/05/06の呼び出し、Webの既存Routeの呼び出しを
 * すべて変更する必要がある。そのため、Web用のインターフェースを
 * 別に定義する（既存の型・実装・呼び出しには影響しない）。
 *
 * 存在しない候補（別Connectionの候補を含む）に対するupdateStatus・hideByManagerは、
 * 既存インターフェースの説明（hideByManager：対象候補が存在しない場合はエラー）と同じく
 * エラーを投げる。
 */
export interface ConnectionScopedCandidateRepository {
  findAll(connectionId: string): Promise<CandidateRecord[]>;
  findById(connectionId: string, candidateId: number): Promise<CandidateRecord | undefined>;
  findByActorUserId(connectionId: string, actorUserId: string): Promise<CandidateRecord[]>;
  updateStatus(connectionId: string, candidateId: number, status: CandidateStatus): Promise<void>;
  /**
   * 複数候補のstatusを一括更新する（bulk-adopt用）。
   * 指定した候補（重複を除く）のすべてを更新できた場合だけ確定し、一部しか更新できなかった
   * 場合は何も確定させずエラーとする（部分更新を残さない）。
   */
  updateStatusBulk(
    connectionId: string,
    candidateIds: readonly number[],
    status: CandidateStatus,
  ): Promise<void>;
  hideByManager(
    connectionId: string,
    candidateId: number,
    hideReasonType: NonNullable<CandidateRecord["hideReasonType"]>,
    hideReasonNote?: string,
  ): Promise<void>;
}

/**
 * インメモリ実装。テスト・ローカル動作確認専用。本番では使わない。
 */
export class InMemoryCandidateRepository implements CandidateRepository {
  private records = new Map<number, CandidateRecord>();
  private idempotencyIndex = new Map<string, number>(); // key: messageId:actorUserId:signalType
  private nextId = 1;

  private idempotencyKey(
    channelId: string,
    messageId: string,
    actorUserId: string,
    signalType: string,
  ): string {
    // Microsoft Graph公式仕様（chatMessage.idはchat/channel単位でのみ一意。
    // https://learn.microsoft.com/en-us/graph/teams-messaging-overview）に基づき、
    // 冪等性の境界をchannel単位とする。teamIdは、channelIdがFK_CANDIDATE_TARGET経由で
    // 既にteam文脈を一意に含意するため含めない（SQL側のUQ_CANDIDATE_IDEMPOTENCYと
    // 完全に一致させる：003_candidate_idempotency_channel.sql参照）。
    return `${channelId}:${messageId}:${actorUserId}:${signalType}`;
  }

  // connectionIdはインターフェースへの追従のみ（InMemory実装は候補を
  // Connection単位では保持しない）。
  // レコードのconnectionIdにだけは保持する（Azure SQL実装のrowToRecordと
  // 同じくCandidateRecord.connectionIdを返すため）。冪等キー・検索はConnection単位に
  // していない（既存どおり）。
  async insertSeed(
    seed: CandidateSeed,
    enrichment: CandidateEnrichment,
    detectedAt: string,
    selfReviewDeadline: string,
    connectionId: string,
  ): Promise<InsertResult> {
    const key = this.idempotencyKey(
      seed.channelId,
      seed.messageId,
      seed.actorUserId,
      seed.signalType,
    );
    const existingId = this.idempotencyIndex.get(key);
    if (existingId !== undefined) {
      return { candidateId: existingId, inserted: false };
    }

    const candidateId = this.nextId++;
    const record: CandidateRecord = {
      candidateId,
      teamId: seed.teamId,
      channelId: seed.channelId,
      messageId: seed.messageId,
      parentMessageId: seed.parentMessageId,
      signalType: seed.signalType,
      actorUserId: seed.actorUserId,
      actorDisplayName: seed.actorDisplayName,
      counterpartUserIds: seed.counterpartUserIds,
      messageDate: seed.messageDate,
      detectedAt,
      selfReviewDeadline,
      sourceText: seed.sourceText,
      status: "pending_self_review",
      actionDetail: enrichment.actionDetail,
      evidenceText: enrichment.evidenceText,
      summary: enrichment.summary,
      categories: enrichment.categories,
      confidence: calculateConfidence(seed),
      knowledgeCandidate: enrichment.knowledgeCandidate,
      suggestedQuestions: enrichment.suggestedQuestions,
      selfUseFlag: false,
      connectionId,
    };
    this.records.set(candidateId, record);
    this.idempotencyIndex.set(key, candidateId);
    return { candidateId, inserted: true };
  }

  async findById(candidateId: number): Promise<CandidateRecord | undefined> {
    return this.records.get(candidateId);
  }

  async findAll(): Promise<CandidateRecord[]> {
    return [...this.records.values()];
  }

  async updateStatus(candidateId: number, status: CandidateStatus): Promise<void> {
    const record = this.records.get(candidateId);
    if (!record) throw new Error(`candidateId=${candidateId} が見つかりません`);
    record.status = status;
  }

  async findPendingSelfReviewPastDeadline(nowIso: string): Promise<CandidateRecord[]> {
    const now = new Date(nowIso).getTime();
    return [...this.records.values()].filter(
      (r) =>
        r.status === "pending_self_review" &&
        new Date(r.selfReviewDeadline).getTime() <= now &&
        // 論理削除済みの候補は自動公開しない（Azure SQL実装と同じ条件）。
        r.deletedAt === undefined,
    );
  }

  async findVisibleToManager(managedUserIds: readonly string[]): Promise<CandidateRecord[]> {
    // 既存のfilterForManager（pending_self_review・hidden_by_self・配下メンバー判定の
    // 3条件を持つ）をそのまま再利用する。ロジックの二重実装を避けるため。
    return filterForManager([...this.records.values()], managedUserIds);
  }

  async findByActorUserId(actorUserId: string): Promise<CandidateRecord[]> {
    // statusによる除外は行わない（本人は全ステータスを閲覧できるため）。
    return [...this.records.values()].filter((r) => r.actorUserId === actorUserId);
  }

  async hideByManager(
    candidateId: number,
    hideReasonType: NonNullable<CandidateRecord["hideReasonType"]>,
    hideReasonNote?: string,
  ): Promise<void> {
    const record = this.records.get(candidateId);
    if (!record) throw new Error(`candidateId=${candidateId} が見つかりません`);
    // 単一のレコード参照への代入のみ（InMemory実装のため、途中状態が残ることはない）。
    record.status = "hidden_by_manager";
    record.hideReasonType = hideReasonType;
    record.hideReasonNote = hideReasonNote;
    record.hiddenBy = "manager";
  }

  async softDeleteByActorUserId(actorUserId: string, deletedAtIso: string): Promise<number[]> {
    const deletedCandidateIds: number[] = [];
    for (const record of this.records.values()) {
      if (record.actorUserId !== actorUserId) continue;
      if (record.deletedAt !== undefined) continue; // 既に論理削除済みは対象外（人間決定）
      // statusは変更しない（人間決定）。deletedAt（と、追加した理由）を設定する。
      record.deletedAt = deletedAtIso;
      // この経路は退職者検知（JOB-07）専用のため理由は
      // 'terminated_user' 固定。本人削除申請（'self_request'）はWebのAPIが書き込む経路で、
      // そちらは deleted_at が既に入っているため上記のcontinueで対象外になる
      // （＝本人申請の理由をJOB-07が上書きすることはない）。
      record.deletedReason = "terminated_user";
      deletedCandidateIds.push(record.candidateId);
    }
    return deletedCandidateIds;
  }

  async deleteByMessageDateBefore(beforeIso: string): Promise<number[]> {
    const deletedCandidateIds: number[] = [];
    for (const record of this.records.values()) {
      if (record.deletedAt !== undefined) continue; // 経路③（既に論理削除済み）とは相互排他
      if (record.messageDate > beforeIso) continue;
      deletedCandidateIds.push(record.candidateId);
    }
    // InMemory実装ではT_CANDIDATE_COMMENT等に相当する別データ構造を持たないため、
    // 削除はrecordsからの除去のみで完結する（Azure SQL側のCASCADEに相当する処理は不要）。
    for (const id of deletedCandidateIds) {
      this.records.delete(id);
    }
    return deletedCandidateIds;
  }

  /**
   * 本人削除申請（deleted_reason = 'self_request'）のみを対象に、
   * deleted_atが指定時刻以前の候補を物理削除する（JOB-08の経路②。保持期間は暦日7日）。
   */
  async deleteSelfRequestedBefore(beforeIso: string): Promise<number[]> {
    const deletedCandidateIds: number[] = [];
    for (const record of this.records.values()) {
      if (record.deletedReason !== "self_request") continue;
      if (record.deletedAt === undefined) continue;
      if (record.deletedAt > beforeIso) continue;
      deletedCandidateIds.push(record.candidateId);
    }
    for (const id of deletedCandidateIds) {
      this.records.delete(id);
    }
    return deletedCandidateIds;
  }

  async deleteByDeletedAtBefore(beforeIso: string): Promise<number[]> {
    const deletedCandidateIds: number[] = [];
    for (const record of this.records.values()) {
      if (record.deletedAt === undefined) continue;
      if (record.deletedAt > beforeIso) continue;
      // 本人削除申請はこの経路（30日）の対象外。
      // deleted_reasonがNULLの既存データは、従来どおりこの経路で削除する。
      if (record.deletedReason === "self_request") continue;
      deletedCandidateIds.push(record.candidateId);
    }
    for (const id of deletedCandidateIds) {
      this.records.delete(id);
    }
    return deletedCandidateIds;
  }

  /** テスト用：内部状態を全消去する */
  clear(): void {
    this.records.clear();
    this.idempotencyIndex.clear();
    this.nextId = 1;
  }
}

/**
 * Azure SQL実装（T_CANDIDATE）。初期の時点では、既存のAzure SQL実装
 * パターン（単一テーブルの単純SELECT/UPDATE）で対応可能な6メソッドのみを実装する。
 *
 * findVisibleToManager（可変長IN句の設計が必要）・
 * insertSeed（UQ_CANDIDATE_IDEMPOTENCYとの冪等性整合の設計が必要）は、
 * 別途扱う。呼び出された場合は、実装漏れとして黙って動くのではなく、
 * 明示的にエラーを投げる（未実装であることを呼び出し元が確実に検知できるようにする）。
 *
 * 【counterpartUserIdsについて】T_CANDIDATEには対応する列がなく、
 * T_CANDIDATE_COUNTERPART（1対多の別テーブル）に格納されている。
 * CandidateRecord.counterpartUserIdsという既存フィールドを正しく満たすため、
 * 対象候補ごとにT_CANDIDATE_COUNTERPARTへの追加SELECTを行う
 * （新しい仕様の追加ではなく、既存スキーマ・既存型定義への忠実な対応）。
 *
 * 【categories / suggestedQuestionsについて】T_CANDIDATE側はJSON配列文字列
 * （NVARCHAR）として格納される設計（SQLスキーマのコメントで既存確認済み）。
 * JSON.parse/JSON.stringifyで変換する。
 */
export class AzureSqlCandidateRepository implements CandidateRepository {
  constructor(private getPool: () => Promise<sql.ConnectionPool>) {}

  private async fetchCounterpartUserIds(
    pool: sql.ConnectionPool,
    candidateId: number,
  ): Promise<string[]> {
    const result = await pool
      .request()
      .input("candidateId", sql.BigInt, candidateId)
      .query("SELECT user_id FROM T_CANDIDATE_COUNTERPART WHERE candidate_id = @candidateId");
    return (result.recordset as { user_id: string }[]).map((row) => row.user_id);
  }

  private async rowToRecord(
    pool: sql.ConnectionPool,
    row: Record<string, unknown>,
  ): Promise<CandidateRecord> {
    const candidateId = row.candidate_id as number;
    return {
      candidateId,
      teamId: row.team_id as string,
      channelId: row.channel_id as string,
      messageId: row.message_id as string,
      parentMessageId: (row.parent_message_id as string | null) ?? undefined,
      signalType: row.signal_type as string,
      actorUserId: row.actor_user_id as string,
      actorDisplayName: "", // T_CANDIDATEに列がなく、M_USER結合はこの実装のスコープ外
      counterpartUserIds: await this.fetchCounterpartUserIds(pool, candidateId),
      messageDate: (row.message_date as Date).toISOString(),
      detectedAt: (row.detected_at as Date).toISOString(),
      selfReviewDeadline: (row.self_review_deadline as Date).toISOString(),
      sourceText: "", // T_CANDIDATEに対応する列が存在しない（既存スキーマ通り）
      actionDetail: (row.action_detail as string) ?? "",
      summary: (row.summary as string) ?? "",
      evidenceText: (row.evidence_text as string) ?? "",
      categories: row.categories ? (JSON.parse(row.categories as string) as string[]) : [],
      confidence: row.confidence as CandidateRecord["confidence"],
      knowledgeCandidate: row.knowledge_candidate as boolean,
      suggestedQuestions: row.suggested_questions
        ? (JSON.parse(row.suggested_questions as string) as string[])
        : [],
      selfUseFlag: row.self_use_flag as boolean,
      status: row.status as CandidateRecord["status"],
      hideReasonType: (row.hide_reason_type as string | null) ?? undefined,
      hideReasonNote: (row.hide_reason_note as string | null) ?? undefined,
      hiddenBy: (row.hidden_by as CandidateRecord["hiddenBy"] | null) ?? undefined,
      deletedAt: (row.deleted_at as Date | null)?.toISOString(),
      deletedReason: (row.deleted_reason as CandidateDeletedReason | null) ?? undefined,
      connectionId: row.connection_id as string,
    };
  }

  async findById(candidateId: number): Promise<CandidateRecord | undefined> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("candidateId", sql.BigInt, candidateId)
      .query("SELECT * FROM T_CANDIDATE WHERE candidate_id = @candidateId");
    const row = result.recordset[0] as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return this.rowToRecord(pool, row);
  }

  async findAll(): Promise<CandidateRecord[]> {
    const pool = await this.getPool();
    const result = await pool.request().query("SELECT * FROM T_CANDIDATE");
    return Promise.all(
      (result.recordset as Record<string, unknown>[]).map((row) => this.rowToRecord(pool, row)),
    );
  }

  async updateStatus(candidateId: number, status: CandidateStatus): Promise<void> {
    const pool = await this.getPool();
    await pool
      .request()
      .input("candidateId", sql.BigInt, candidateId)
      .input("status", sql.NVarChar(30), status)
      .query("UPDATE T_CANDIDATE SET status = @status WHERE candidate_id = @candidateId");
  }

  async findPendingSelfReviewPastDeadline(nowIso: string): Promise<CandidateRecord[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("now", sql.DateTime2, new Date(nowIso))
      .query(
        // 論理削除済み（本人削除申請＝FR-604／退職者削除＝FR-608）の候補は
        // 自動公開（visible_to_manager化）の対象から除外する。
        // 既存のstatus条件・期限条件は変更していない。
        "SELECT * FROM T_CANDIDATE WHERE status = 'pending_self_review' " +
          "AND self_review_deadline <= @now AND deleted_at IS NULL",
      );
    return Promise.all(
      (result.recordset as Record<string, unknown>[]).map((row) => this.rowToRecord(pool, row)),
    );
  }

  async findByActorUserId(actorUserId: string): Promise<CandidateRecord[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("actorUserId", sql.NVarChar(100), actorUserId)
      .query("SELECT * FROM T_CANDIDATE WHERE actor_user_id = @actorUserId");
    return Promise.all(
      (result.recordset as Record<string, unknown>[]).map((row) => this.rowToRecord(pool, row)),
    );
  }

  async hideByManager(
    candidateId: number,
    hideReasonType: NonNullable<CandidateRecord["hideReasonType"]>,
    hideReasonNote?: string,
  ): Promise<void> {
    const pool = await this.getPool();
    await pool
      .request()
      .input("candidateId", sql.BigInt, candidateId)
      .input("hideReasonType", sql.NVarChar(30), hideReasonType)
      .input("hideReasonNote", sql.NVarChar(500), hideReasonNote ?? null)
      .query(
        "UPDATE T_CANDIDATE SET status = 'hidden_by_manager', " +
          "hide_reason_type = @hideReasonType, hide_reason_note = @hideReasonNote, " +
          "hidden_by = 'manager' WHERE candidate_id = @candidateId",
      );
  }

  async softDeleteByActorUserId(actorUserId: string, deletedAtIso: string): Promise<number[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("actorUserId", sql.NVarChar(100), actorUserId)
      .input("deletedAt", sql.DateTime2, new Date(deletedAtIso))
      .query(
        // この経路は退職者検知（JOB-07）専用のため、理由は
        // 'terminated_user' 固定とする。本人削除申請（'self_request'）の行は
        // deleted_at が既に入っており、下のWHERE句（deleted_at IS NULL）で対象外に
        // なるため、本人申請の理由をJOB-07が上書きすることはない。
        "UPDATE T_CANDIDATE SET deleted_at = @deletedAt, deleted_reason = 'terminated_user' " +
          "OUTPUT INSERTED.candidate_id " +
          "WHERE actor_user_id = @actorUserId AND deleted_at IS NULL",
      );
    return (result.recordset as { candidate_id: number }[]).map((row) => row.candidate_id);
  }

  async deleteByMessageDateBefore(beforeIso: string): Promise<number[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("before", sql.DateTime2, new Date(beforeIso))
      .query(
        "DELETE FROM T_CANDIDATE " +
          "OUTPUT DELETED.candidate_id " +
          "WHERE message_date <= @before AND deleted_at IS NULL",
      );
    // T_CANDIDATE_COMMENT・T_CANDIDATE_COUNTERPART・T_CANDIDATE_REACTIONは
    // 既存のON DELETE CASCADE制約によりDB側で自動削除される。
    // アプリケーション側で個別にDELETEしない。
    return (result.recordset as { candidate_id: number }[]).map((row) => row.candidate_id);
  }

  /**
   * 本人削除申請（deleted_reason = 'self_request'）のみを対象に、
   * deleted_atが指定時刻以前の候補を物理削除する（JOB-08の経路②。保持期間は暦日7日）。
   * 子テーブル（T_CANDIDATE_COMMENT・T_CANDIDATE_COUNTERPART・T_CANDIDATE_REACTION）は
   * ON DELETE CASCADEでDB側が削除する（2026-10-08にsys.foreign_keysで実測確認）。
   */
  async deleteSelfRequestedBefore(beforeIso: string): Promise<number[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("before", sql.DateTime2, new Date(beforeIso))
      .query(
        "DELETE FROM T_CANDIDATE " +
          "OUTPUT DELETED.candidate_id " +
          "WHERE deleted_at IS NOT NULL AND deleted_at <= @before " +
          "AND deleted_reason = 'self_request'",
      );
    return (result.recordset as { candidate_id: number }[]).map((row) => row.candidate_id);
  }

  async deleteByDeletedAtBefore(beforeIso: string): Promise<number[]> {
    const pool = await this.getPool();
    const result = await pool
      .request()
      .input("before", sql.DateTime2, new Date(beforeIso))
      .query(
        // 本人削除申請（'self_request'）はこの経路（30日）の対象外。
        // deleted_reasonがNULLの既存データは、従来どおりこの経路で削除する
        // （既存データをUPDATEせずに従来の扱いを維持するため、NULLを明示的に含める）。
        "DELETE FROM T_CANDIDATE " +
          "OUTPUT DELETED.candidate_id " +
          "WHERE deleted_at IS NOT NULL AND deleted_at <= @before " +
          "AND (deleted_reason IS NULL OR deleted_reason = 'terminated_user')",
      );
    return (result.recordset as { candidate_id: number }[]).map((row) => row.candidate_id);
  }

  async findVisibleToManager(managedUserIds: readonly string[]): Promise<CandidateRecord[]> {
    // InMemory実装（filterForManager）と同じ挙動：配下が0人の場合は、クエリを実行せず
    // 即座に空配列を返す。SQL Serverの`IN ()`は構文エラーになるため、この分岐は
    // 新しい仕様ではなく、既存InMemory実装の挙動をAzure SQLでも正しく再現するために必要。
    if (managedUserIds.length === 0) return [];

    const pool = await this.getPool();
    const request = pool.request();
    // 可変長IN句の安全なパラメータ化：mssql.Table（TVP）はSQL側にUser-Defined Table Type
    // の事前定義（DBスキーマ変更）を要するため使用しない。
    // 代わりに、配列の要素数に応じて動的にプレースホルダ名を生成する方式を採る
    // （SQL文字列への値の直接連結は行わない。プレースホルダ名のみを動的に生成し、
    // 値自体は必ず.input()経由で渡す）。
    const placeholders = managedUserIds.map((userId, i) => {
      const paramName = `managedUserId${i}`;
      request.input(paramName, sql.NVarChar(100), userId);
      return `@${paramName}`;
    });

    const result = await request.query(
      `SELECT * FROM T_CANDIDATE WHERE actor_user_id IN (${placeholders.join(", ")}) ` +
        "AND status NOT IN ('pending_self_review', 'hidden_by_self')",
    );
    return Promise.all(
      (result.recordset as Record<string, unknown>[]).map((row) => this.rowToRecord(pool, row)),
    );
  }

  async insertSeed(
    seed: CandidateSeed,
    enrichment: CandidateEnrichment,
    detectedAt: string,
    selfReviewDeadline: string,
    connectionId: string,
  ): Promise<InsertResult> {
    const pool = await this.getPool();

    // 事前SELECT：冪等性キー（channel単位に変更済み。
    // 003_candidate_idempotency_channel.sqlのUQ_CANDIDATE_IDEMPOTENCYと一致させる）
    // に一致する既存候補があれば、INSERTせずそのcandidateIdを返す。
    const existing = await this.findExistingByIdempotencyKey(pool, seed);
    if (existing !== undefined) {
      return { candidateId: existing, inserted: false };
    }

    try {
      return await this.insertCandidate(
        pool,
        seed,
        enrichment,
        detectedAt,
        selfReviewDeadline,
        connectionId,
      );
    } catch (err) {
      // 並行実行時、事前SELECTと本INSERTの間に他リクエストが同じキーで先に登録した場合、
      // SQL Serverのネイティブエラー2627（UNIQUE制約違反）が発生する。これは異常系ではなく、
      // insertSeedの意味論上「正常な競合結果」（既存を検出したのと同じ扱い）であるため、
      // 再度SELECTして既存レコードを返す。これ以外のエラーはキャッチせずそのまま伝播させる
      // （既存6メソッドと同じく、Repository層でエラーを握りつぶさない一貫した方針）。
      const sqlError = err as { number?: number };
      if (sqlError.number === 2627 || sqlError.number === 2601) {
        const existingAfterRace = await this.findExistingByIdempotencyKey(pool, seed);
        if (existingAfterRace !== undefined) {
          return { candidateId: existingAfterRace, inserted: false };
        }
      }
      throw err;
    }
  }

  private async findExistingByIdempotencyKey(
    pool: sql.ConnectionPool,
    seed: CandidateSeed,
  ): Promise<number | undefined> {
    const result = await pool
      .request()
      .input("channelId", sql.NVarChar(200), seed.channelId)
      .input("messageId", sql.NVarChar(200), seed.messageId)
      .input("actorUserId", sql.NVarChar(100), seed.actorUserId)
      .input("signalType", sql.NVarChar(20), seed.signalType)
      .query(
        "SELECT candidate_id FROM T_CANDIDATE WHERE channel_id = @channelId " +
          "AND message_id = @messageId AND actor_user_id = @actorUserId " +
          "AND signal_type = @signalType",
      );
    const row = result.recordset[0] as { candidate_id: number } | undefined;
    return row?.candidate_id;
  }

  private async insertCandidate(
    pool: sql.ConnectionPool,
    seed: CandidateSeed,
    enrichment: CandidateEnrichment,
    detectedAt: string,
    selfReviewDeadline: string,
    connectionId: string,
  ): Promise<InsertResult> {
    const result = await pool
      .request()
      .input("connectionId", sql.NVarChar(50), connectionId)
      .input("teamId", sql.NVarChar(100), seed.teamId)
      .input("channelId", sql.NVarChar(200), seed.channelId)
      .input("messageId", sql.NVarChar(200), seed.messageId)
      .input("signalType", sql.NVarChar(20), seed.signalType)
      .input("actorUserId", sql.NVarChar(100), seed.actorUserId)
      .input("messageDate", sql.DateTime2, new Date(seed.messageDate))
      .input("detectedAt", sql.DateTime2, new Date(detectedAt))
      .input("actionDetail", sql.NVarChar(1000), enrichment.actionDetail)
      .input("summary", sql.NVarChar(2000), enrichment.summary)
      .input("evidenceText", sql.NVarChar(1000), enrichment.evidenceText)
      .input("categories", sql.NVarChar(500), JSON.stringify(enrichment.categories))
      .input("confidence", sql.NVarChar(10), calculateConfidence(seed))
      .input("knowledgeCandidate", sql.Bit, enrichment.knowledgeCandidate)
      .input(
        "suggestedQuestions",
        sql.NVarChar(1000),
        JSON.stringify(enrichment.suggestedQuestions),
      )
      .input("selfReviewDeadline", sql.DateTime2, new Date(selfReviewDeadline))
      // 親メッセージIDが取得できていない場合はNULLを書き込む
      // （推測値を入れない）。mssqlドライバーはundefinedをNULLとして送らないため、
      // 明示的に null へ変換する。
      .input("parentMessageId", sql.NVarChar(200), seed.parentMessageId ?? null)
      .query(
        "INSERT INTO T_CANDIDATE (connection_id, team_id, channel_id, message_id, parent_message_id, " +
          "signal_type, " +
          "actor_user_id, message_date, detected_at, action_detail, summary, evidence_text, " +
          "categories, confidence, knowledge_candidate, suggested_questions, status, " +
          "self_review_deadline, self_use_flag) " +
          "OUTPUT INSERTED.candidate_id " +
          "VALUES (@connectionId, @teamId, @channelId, @messageId, @parentMessageId, " +
          "@signalType, @actorUserId, @messageDate, " +
          "@detectedAt, @actionDetail, @summary, @evidenceText, @categories, @confidence, " +
          "@knowledgeCandidate, @suggestedQuestions, 'pending_self_review', @selfReviewDeadline, 0)",
      );

    // counterpartUserIdsをT_CANDIDATE_COUNTERPARTへ登録する（確認済みの通り、
    // 別テーブル。1候補に対して複数counterpartがありうる）。
    const candidateId = (result.recordset[0] as { candidate_id: number }).candidate_id;
    for (const counterpartUserId of seed.counterpartUserIds) {
      await pool
        .request()
        .input("connectionId", sql.NVarChar(50), connectionId)
        .input("candidateId", sql.BigInt, candidateId)
        .input("userId", sql.NVarChar(100), counterpartUserId)
        .query(
          "INSERT INTO T_CANDIDATE_COUNTERPART (connection_id, candidate_id, user_id) " +
            "VALUES (@connectionId, @candidateId, @userId)",
        );
    }

    return { candidateId, inserted: true };
  }
}
