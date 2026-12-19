/**
 * 候補（candidate）関連の型定義。
 * 対応：基本設計書 6.2節（T_CANDIDATE等のテーブル定義）、9節（要件定義書のデータモデル）
 *
 * DBスキーマそのものではなく、アプリケーションコード内で扱うための型。
 * フィールド名はDBのスネークケースではなくキャメルケースにしている
 * （DB層とのマッピングはリポジトリ層で行う想定。本PoC段階では未実装）。
 */

/** 候補の状態遷移。基本設計書 2.3節に対応 */
export type CandidateStatus =
  | "pending_self_review" // 本人確認中（本人のみ閲覧可）
  | "hidden_by_self" // 本人が非表示にした（管理者には不可視）
  | "visible_to_manager" // 管理者確認可
  | "adopted" // 管理者が採用
  | "hidden_by_manager"; // 管理者が非表示（理由は本人に非公開）

/** 信頼度。要件定義書 9.2節に対応 */
export type ConfidenceLevel = "high" | "medium" | "low";

/** 候補の生成経路。要件定義書 FR-310・基本設計書 5.4節に対応 */
export type SignalType = "reaction" | "mention";

/** 感謝・リアクションをした側（相手）。複数人が該当しうる（基本設計書 6.2節） */
export interface CandidateCounterpart {
  aadObjectId: string;
  displayName: string;
}

/**
 * 候補に付与されたリアクション。誰が付けたかを含めて保持する
 * （基本設計書 6.2節 T_CANDIDATE_REACTION）。
 */
export interface CandidateReaction {
  reactionType: string; // Graph APIから取得した生値。9.1節「確認済み」区分外はPoC-02で確定させる
  reactorAadObjectId: string;
}

/**
 * 候補へのコメント（基本設計書 6.2節 T_CANDIDATE_COMMENT）。
 * 本人（FR-603）・管理者（FR-403）のいずれのコメントも同じ型で表現し、
 * authorTypeで区別する。
 */
export interface CandidateComment {
  authorType: "self" | "manager";
  authorAadObjectId: string;
  commentText: string;
  createdAt: string; // ISO 8601
}

/**
 * 候補（T_CANDIDATEに対応するアプリケーション層の型）。
 * 一意性は message_id + actor_user_id + signal_type の複合キーで担保する
 * （要件定義書 FR-106、基本設計書 6.2節）。
 */
export interface Candidate {
  id?: number; // DB採番。生成前はundefined
  source: "teams";
  teamId: string;
  channelId: string;
  messageId: string;
  signalType: SignalType;

  actorAadObjectId: string;
  actorDisplayName: string;
  actorIsGuest: boolean;

  counterparts: CandidateCounterpart[];

  messageDate: string; // ISO 8601
  detectedAt: string; // ISO 8601

  positiveWords: string[];
  reactions: CandidateReaction[]; // Graph APIから取得したreactionTypeを、誰が付けたかとあわせて保持

  categories: string[];
  actionDetail: string; // FR-306：対象者が具体的に何をしたか
  summary: string;
  evidenceText: string; // 必要最小限の根拠抜粋（全文は保持しない）

  confidence: ConfidenceLevel;
  knowledgeCandidate: boolean; // FR-307。精度目標を設けない参考フラグ（要件定義書9.4節）

  /** 常にmanager_and_selfに固定（要件定義書2節）。MVPでは変更不可の値だが、将来の拡張に備えて型に含めている */
  privacyLevel: "manager_and_self";

  status: CandidateStatus;
  selfReviewDeadline: string; // ISO 8601。生成から暦日3日後（要件定義書FR-606）
  selfUseFlag: boolean; // 本人が「振り返りに使う」を設定したか（要件定義書FR-602）

  hideReasonType?: "誤検出" | "対象外" | "本人の非公開希望" | "その他";
  hideReasonNote?: string;
  hiddenBy?: "self" | "manager";

  /**
   * コメント（FR-403・FR-603）。本人・管理者どちらのコメントも同じ配列に含める
   * （CandidateComment.authorTypeで区別する）。
   * 【仕様と実装の不一致の是正】この型定義にはCandidateComment型が既に存在したが、
   * Candidate本体にコメントを保持するフィールドがなく、画面側でコメント機能を
   * 実装しようとした際に気づいた欠落。
   */
  comments?: CandidateComment[];

  deletedAt?: string; // 論理削除日時
}

/**
 * 本人候補一覧API等のレスポンス型。
 * 対応：判明した事実（Candidateの必須フィールドのうち
 * actorIsGuest・positiveWords・reactionsは、現在のCandidateRepository・SQLスキーマに
 * 対応するデータ取得経路が存在しない）を踏まえ、Candidateを変更・optional化せず、
 * 「APIが実際に返せるデータだけ」を表現する専用型として新設した。
 *
 * 【Candidateとの差分】
 * - actorIsGuest・positiveWords・reactions・comments：含めない
 *   （ダミー値での補完は行わない。取得経路が新設され次第、別途対応する）
 * - counterparts（CandidateCounterpart[]、displayName込み）ではなく、
 *   counterpartUserIds（string[]、IDのみ）とする。CandidateRecordに実在する
 *   データ（counterpartUserIds）を破棄せず、displayName解決（M_USER突き合わせ）を
 *   伴わない形でそのまま渡す。
 *
 * 本番でこれらのフィールドが取得可能になった場合、CandidateApiResponseを
 * Candidateへ近づけていく形で拡張することを想定している（今回は行わない）。
 */
export interface CandidateApiResponse {
  id?: number;
  source: "teams";
  teamId: string;
  channelId: string;
  messageId: string;
  /**
   * スレッドの親（ルート）メッセージID。
   * Teamsのディープリンクが要求する parentMessageId に対応する。
   * 取得できていない候補ではundefinedになる。
   */
  parentMessageId?: string;
  signalType: SignalType;

  actorAadObjectId: string;
  actorDisplayName: string;

  /** CandidateRecord.counterpartUserIdsをそのまま渡す。displayName解決は今回のスコープ外 */
  counterpartUserIds: string[];

  messageDate: string;
  detectedAt: string;

  categories: string[];
  actionDetail: string;
  summary: string;
  evidenceText: string;

  confidence: ConfidenceLevel;
  knowledgeCandidate: boolean;

  privacyLevel: "manager_and_self";

  status: CandidateStatus;
  selfReviewDeadline: string;
  selfUseFlag: boolean;

  hideReasonType?: "誤検出" | "対象外" | "本人の非公開希望" | "その他";
  hideReasonNote?: string;
  hiddenBy?: "self" | "manager";

  deletedAt?: string;

  /**
   * 候補に付与されたコメント（本人＝FR-603・管理者＝FR-403）。
   * T_CANDIDATE_COMMENTから取得できた場合のみ設定する。CandidateRecordには対応する
   * フィールドが無く、candidateApiMapperは型変換のみを責務とするため、このフィールドは
   * Route側で（Mapper変換後に）付与する。取得経路を持たない呼び出し元では未設定の
   * ままでよい（ダミー値による補完は行わない）。
   */
  comments?: CandidateComment[];
}

/**
 * AI分析の出力スキーマ（Azure OpenAI Structured Outputsで強制する形）。
 * 対応：要件定義書 FR-308、基本設計書 5.3節
 *
 * 【レビューでの整理】confidenceはAIの出力から除外した（要件定義書9.2節・基本設計書5.5節の
 * とおり、感謝キーワード・リアクション・スレッド返信の3信号を機械的にカウントして別途決定する。
 * AIの主観判断より一貫性が高いため）。また、当初あった"reaction"（周囲の反応）フィールドは
 * summary（感謝された文脈を含む要約）と内容が重複していたため統合し、代わりに
 * evidenceText（根拠となる抜粋。基本設計書6.2節のDBスキーマに元々存在していたがAI出力
 * スキーマへの反映が漏れていた）を正式に追加した。
 */
export interface AiExtractionResult {
  actionDetail: string;
  summary: string;
  evidenceText: string;
  categories: string[];
  knowledgeCandidate: boolean;
  suggestedQuestions: string[];
}
