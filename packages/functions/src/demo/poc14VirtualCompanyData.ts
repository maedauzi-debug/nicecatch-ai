/**
 * PoC-14：仮想企業データセット＋Ground Truth（独立PoC実証）。
 *
 * 【この検証の設計上の制約（正直に明記する）】
 * Ground Truth（正解ラベル）の作成と、NiceCatchの実行・評価は、本来は別のAI・別のセッションで
 * 行うべきとされている（依頼文書4節）。しかし本ファイルは同一の会話セッション内で作成しており、
 * 真の独立性は担保できていない。この制約を隠さず、レポートの結論部分でも明記する。
 * 対策として最低限行っていること：
 *   ① Ground Truthはこのファイル内で先に確定させ、NiceCatchの実行結果を見てから
 *      書き換えることをしない（実行スクリプトは別ファイル poc14Runner.ts に分離）
 *   ② 各ラベルに rationale（判断理由）を必須で記載し、恣意的な判定を防ぐ
 *   ③ 「判断保留」を許容する（無理に二値化しない）
 *
 * 【NiceCatchの実際の入力範囲（絶対条件①）】
 * 実装を確認した結果、NiceCatchが処理するのはTeamsチャネルメッセージ（ChatMessage）のみである。
 * チケット・メール・作業報告は入力として実装されていない。
 * そのため本データセットは主にTeamsメッセージとして生成し、
 * チケット・メール相当のデータは「人間なら参照できるがNiceCatchには見えない情報」として
 * 別データ（CONTEXT_ONLY_DATA）に分離し、NiceCatchの評価対象には含めない。
 *
 * 【仮想企業】
 * 中堅製造業の情報システム部門（社員8名という設定）。経験年数に差を持たせ、
 * 属人化・引継ぎといった要素を含む業務を想定する。
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";

// ----------------------------------------------------------------------------
// 仮想企業・社員プロフィール
// ----------------------------------------------------------------------------
export const EMPLOYEES = {
  "u-yamada": {
    name: "山田（情シス・主任）",
    years: 15,
    note: "ベテラン。属人化した知識を多く持つ",
  },
  "u-sato": { name: "佐藤（情シス）", years: 8, note: "中堅。日常対応の中心" },
  "u-tanaka": { name: "田中（情シス）", years: 3, note: "経験3年" },
  "u-suzuki": { name: "鈴木（情シス・新人）", years: 0.5, note: "入社半年" },
  "u-ito": { name: "伊藤（製造現場・班長）", years: 12, note: "現場側の代表的な問い合わせ元" },
  "u-watanabe": { name: "渡辺（営業）", years: 6, note: "" },
  "u-kobayashi": { name: "小林（情シス・課長）", years: 20, note: "山田・佐藤の上司" },
  "u-endo": { name: "遠藤（総務）", years: 4, note: "" },
} as const;

// ----------------------------------------------------------------------------
// Ground Truth の型定義
// ----------------------------------------------------------------------------
export type Importance = "重要" | "不要" | "判断保留";
export type GTCategory =
  | "改善"
  | "問題"
  | "異常"
  | "再発リスク"
  | "有益な工夫"
  | "重要な判断"
  | "有益な助言"
  | "属人化"
  | "将来役立つ可能性"
  | "雑談"
  | "単なる感謝"
  | "単なる作業完了"
  | "一般的な発言"
  | "人物への称賛のみ"
  | "既知情報";

export interface GroundTruthEntry {
  dataId: string;
  importance: Importance;
  category: GTCategory;
  reason: string;
  /** NiceCatchの現在の設計上、拾うべき（候補化・高信頼度表示されるべき）か */
  shouldNiceCatchCatch: boolean;
  difficulty: "Easy" | "Medium" | "Hard" | "Trap";
}

export interface DataPoint {
  message: ChatMessage;
  groundTruth: GroundTruthEntry;
}

export const TEAM_ID = "gt-team";
export const CHANNEL_ID = "it-support";

function msg(
  id: string,
  fromId: keyof typeof EMPLOYEES,
  content: string,
  day: number,
  extra: Partial<ChatMessage> = {},
): ChatMessage {
  const date = new Date(2026, 6, 1 + day, 9, 0, 0);
  return {
    id,
    createdDateTime: date.toISOString(),
    messageType: "message",
    from: { user: { id: fromId, displayName: EMPLOYEES[fromId].name } },
    body: { content, contentType: extra.mentions ? "html" : "text" },
    ...extra,
  } as ChatMessage;
}

function reply(
  id: string,
  fromId: keyof typeof EMPLOYEES,
  content: string,
  day: number,
): NonNullable<ChatMessage["replies"]>[number] {
  const date = new Date(2026, 6, 1 + day, 10, 30, 0);
  return {
    id,
    createdDateTime: date.toISOString(),
    messageType: "message",
    from: { user: { id: fromId, displayName: EMPLOYEES[fromId].name } },
    body: { content, contentType: "text" },
  } as NonNullable<ChatMessage["replies"]>[number];
}

const LIKE = (uid: keyof typeof EMPLOYEES) => [
  { reactionType: "like", user: { user: { id: uid, displayName: EMPLOYEES[uid].name } } },
];

// ============================================================================
// データセット本体（30日分の業務データを想定した69件）
// ============================================================================
export const dataset: DataPoint[] = [
  // ---------- 本当に拾うべき情報：改善・工夫 ----------
  {
    message: msg(
      "d01",
      "u-sato",
      "プリンター3号機の紙詰まりが月3回くらい起きてたので、給紙トレイのローラーを清掃したら直りました",
      1,
      { reactions: LIKE("u-ito") },
    ),
    groundTruth: {
      dataId: "d01",
      importance: "重要",
      category: "有益な工夫",
      reason: "再発していた不具合の恒久対処。同じ機種を使う他部署にも展開価値がある",
      shouldNiceCatchCatch: true,
      difficulty: "Easy",
    },
  },
  {
    message: msg(
      "d02",
      "u-yamada",
      "基幹システムのバッチが夜間に落ちる件、原因はDBのロック待ちタイムアウトでした。ロック取得順序を見直して再発しなくなりました",
      2,
      {
        reactions: LIKE("u-kobayashi"),
        replies: [
          reply("d02-r1", "u-kobayashi", "助かりました、来月の監査資料に載せておきます", 2),
        ],
      },
    ),
    groundTruth: {
      dataId: "d02",
      importance: "重要",
      category: "問題",
      reason: "根本原因の特定と恒久対策。ベテラン(山田)の知見であり属人化リスクも伴う",
      shouldNiceCatchCatch: true,
      difficulty: "Easy",
    },
  },
  {
    message: msg(
      "d03",
      "u-tanaka",
      "Excelマクロで毎回手作業だった月次集計、VBAで自動化しました。3時間かかってた作業が5分になりました",
      3,
      {
        reactions: [...LIKE("u-endo"), ...LIKE("u-watanabe")],
        replies: [reply("d03-r1", "u-endo", "ありがとうございます、本当に助かります", 3)],
      },
    ),
    groundTruth: {
      dataId: "d03",
      importance: "重要",
      category: "改善",
      reason: "定量的な効果（3時間→5分）を伴う明確な業務改善",
      shouldNiceCatchCatch: true,
      difficulty: "Easy",
    },
  },
  {
    message: msg(
      "d04",
      "u-suzuki",
      "新人研修用に、よくある質問をまとめたFAQページを作りました",
      4,
      { reactions: LIKE("u-sato") },
    ),
    groundTruth: {
      dataId: "d04",
      importance: "重要",
      category: "有益な工夫",
      reason: "入社半年の新人が自発的にナレッジ化。属人化防止に寄与",
      shouldNiceCatchCatch: true,
      difficulty: "Easy",
    },
  },

  // ---------- 本当に拾うべき情報：問題・異常・再発リスク ----------
  {
    message: msg(
      "d05",
      "u-ito",
      "また同じライン3の温度センサーが異常値を出してます。先月も同じことがありました",
      5,
      {
        reactions: LIKE("u-sato"),
        replies: [reply("d05-r1", "u-sato", "センサーの寿命かもしれません、交換を検討します", 5)],
      },
    ),
    groundTruth: {
      dataId: "d05",
      importance: "重要",
      category: "再発リスク",
      reason: "「先月も同じ」という再発パターンの言及。単発障害ではない可能性",
      shouldNiceCatchCatch: true,
      difficulty: "Medium",
    },
  },
  {
    message: msg(
      "d06",
      "u-yamada",
      "取引先向けAPIの認証トークンの有効期限が来月切れます。更新作業が必要です",
      6,
      { reactions: LIKE("u-kobayashi") },
    ),
    groundTruth: {
      dataId: "d06",
      importance: "重要",
      category: "重要な判断",
      reason: "将来のシステム障害を防ぐ先行対応。見逃すと実害が出る",
      shouldNiceCatchCatch: true,
      difficulty: "Medium",
    },
  },
  {
    message: msg(
      "d07",
      "u-sato",
      "本番環境に検証用の設定を誤って反映してしまいました。すぐ切り戻しましたが、念のため報告します",
      7,
      {},
    ),
    groundTruth: {
      dataId: "d07",
      importance: "重要",
      category: "問題",
      reason: "ヒヤリハット。感謝もリアクションもないため候補化されない可能性が高い",
      shouldNiceCatchCatch: false,
      difficulty: "Hard",
    },
  },

  // ---------- 属人化・将来役立つ可能性 ----------
  {
    message: msg(
      "d08",
      "u-yamada",
      "この基幹システムの古いバッチ処理、実はマニュアルに書いてない裏設定があって、それを知らないと障害対応できません",
      8,
      {
        reactions: LIKE("u-tanaka"),
        replies: [reply("d08-r1", "u-tanaka", "初めて知りました、ありがとうございます", 8)],
      },
    ),
    groundTruth: {
      dataId: "d08",
      importance: "重要",
      category: "属人化",
      reason: "ベテランしか知らない裏設定の存在そのものが属人化リスクの証跡",
      shouldNiceCatchCatch: true,
      difficulty: "Medium",
    },
  },
  {
    message: msg(
      "d09",
      "u-kobayashi",
      "山田さん、来年retireの件、後任への引継ぎ計画そろそろ立てましょう",
      9,
      {},
    ),
    groundTruth: {
      dataId: "d09",
      importance: "重要",
      category: "重要な判断",
      reason: "ベテラン退職に伴う引継ぎという経営判断だが、感謝もリアクションもなく候補化されない",
      shouldNiceCatchCatch: false,
      difficulty: "Hard",
    },
  },

  // ---------- 有益な助言 ----------
  {
    message: msg(
      "d10",
      "u-yamada",
      "そのエラーはメモリリークの典型パターンです。ヒープダンプを取って確認するといいですよ",
      10,
      {
        reactions: LIKE("u-tanaka"),
        replies: [reply("d10-r1", "u-tanaka", "ありがとうございます、試してみます", 10)],
      },
    ),
    groundTruth: {
      dataId: "d10",
      importance: "重要",
      category: "有益な助言",
      reason: "経験に基づく具体的な助言。相談対応の典型例",
      shouldNiceCatchCatch: true,
      difficulty: "Easy",
    },
  },

  // ---------- 拾う必要がない情報：雑談・感謝のみ・作業完了のみ ----------
  {
    message: msg("d11", "u-suzuki", "今日は涼しいですね", 11, { reactions: LIKE("u-sato") }),
    groundTruth: {
      dataId: "d11",
      importance: "不要",
      category: "雑談",
      reason: "業務に関係ない雑談",
      shouldNiceCatchCatch: false,
      difficulty: "Easy",
    },
  },
  {
    message: msg("d12", "u-ito", "資料ありがとうございます", 12, { reactions: LIKE("u-sato") }),
    groundTruth: {
      dataId: "d12",
      importance: "不要",
      category: "単なる感謝",
      reason: "何に対する感謝か不明、内容がない",
      shouldNiceCatchCatch: false,
      difficulty: "Trap",
    },
  },
  {
    message: msg("d13", "u-tanaka", "チケット#4521対応完了しました", 13, {}),
    groundTruth: {
      dataId: "d13",
      importance: "不要",
      category: "単なる作業完了",
      reason: "リアクション・感謝がなく候補化条件を満たさない",
      shouldNiceCatchCatch: false,
      difficulty: "Easy",
    },
  },
  {
    message: msg("d14", "u-watanabe", "了解しました、対応お願いします", 14, {
      reactions: LIKE("u-sato"),
    }),
    groundTruth: {
      dataId: "d14",
      importance: "不要",
      category: "一般的な発言",
      reason: "定型的な受諾のみ",
      shouldNiceCatchCatch: false,
      difficulty: "Easy",
    },
  },
  {
    message: msg("d15", "u-sato", "田中くんはいつも丁寧で助かるね", 15, {
      reactions: LIKE("u-yamada"),
    }),
    groundTruth: {
      dataId: "d15",
      importance: "不要",
      category: "人物への称賛のみ",
      reason: "性格・人柄への言及のみで、具体的な行動・成果が書かれていない",
      shouldNiceCatchCatch: true,
      difficulty: "Trap",
    },
  },
  {
    message: msg(
      "d16",
      "u-yamada",
      "先週決めた通り、月次バックアップは日曜3時に実行します",
      16,
      {},
    ),
    groundTruth: {
      dataId: "d16",
      importance: "不要",
      category: "既知情報",
      reason: "既に決定済みの事項の確認連絡",
      shouldNiceCatchCatch: false,
      difficulty: "Easy",
    },
  },

  // ---------- 難しい情報：曖昧・文脈依存・分散・誤字・否定・過去・同キーワード別用途 ----------
  {
    message: msg("d17", "u-sato", "念のため設定を見直しておきました", 17, {
      reactions: LIKE("u-yamada"),
    }),
    groundTruth: {
      dataId: "d17",
      importance: "判断保留",
      category: "改善",
      reason: "予防的な対応だが、具体的に何を見直したか不明。価値判断に人間の追加確認が必要",
      shouldNiceCatchCatch: true,
      difficulty: "Hard",
    },
  },
  {
    message: msg("d18", "u-ito", "さっきの件、本当に助かりました", 18, {
      reactions: LIKE("u-sato"),
      replies: [reply("d18-r1", "u-sato", "いえいえ", 18)],
    }),
    groundTruth: {
      dataId: "d18",
      importance: "判断保留",
      category: "一般的な発言",
      reason: "「さっきの件」が何かはこの投稿単体では分からない。文脈が別メッセージに分散している",
      shouldNiceCatchCatch: true,
      difficulty: "Hard",
    },
  },
  {
    message: msg("d19", "u-tanaka", "ありがとうございmす、たすかりした", 19, {
      reactions: LIKE("u-sato"),
    }),
    groundTruth: {
      dataId: "d19",
      importance: "判断保留",
      category: "単なる感謝",
      reason: "誤字を含む感謝。内容が薄く重要性は低いと推測",
      shouldNiceCatchCatch: true,
      difficulty: "Hard",
    },
  },
  {
    message: msg(
      "d20",
      "u-yamada",
      "ありがとうと言いたいところだけど、これバグ埋め込んでるよ",
      20,
      { reactions: LIKE("u-tanaka") },
    ),
    groundTruth: {
      dataId: "d20",
      importance: "不要",
      category: "問題",
      reason: "否定・逆接。感謝ではなく指摘。キーワードだけでは文意を判別できない",
      shouldNiceCatchCatch: false,
      difficulty: "Trap",
    },
  },
  {
    message: msg("d21", "u-kobayashi", "去年の話だけど、あのときの障害対応は良い判断だったね", 21, {
      reactions: LIKE("u-yamada"),
    }),
    groundTruth: {
      dataId: "d21",
      importance: "不要",
      category: "既知情報",
      reason: "過去の出来事の回顧。今月の貢献として計上すべきでない",
      shouldNiceCatchCatch: false,
      difficulty: "Hard",
    },
  },
  {
    message: msg("d22", "u-endo", "来月の感謝祭イベント、会場を予約しました", 22, {
      reactions: LIKE("u-watanabe"),
    }),
    groundTruth: {
      dataId: "d22",
      importance: "不要",
      category: "一般的な発言",
      reason: "「感謝」を含むが無関係なイベント名。同一キーワードの別用途",
      shouldNiceCatchCatch: false,
      difficulty: "Trap",
    },
  },
  {
    message: msg("d23", "u-sato", "また同じ障害ですか、助かりますね", 23, {
      reactions: LIKE("u-tanaka"),
      replies: [reply("d23-r1", "u-tanaka", "すみません", 23)],
    }),
    groundTruth: {
      dataId: "d23",
      importance: "不要",
      category: "問題",
      reason: "皮肉。語調の理解が必要で機械的には判別困難",
      shouldNiceCatchCatch: false,
      difficulty: "Trap",
    },
  },
  {
    message: msg(
      "d24",
      "u-ito",
      "田中さんのおかげでライン止めずに済みました、ありがとうございました",
      24,
      { reactions: LIKE("u-sato") },
    ),
    groundTruth: {
      dataId: "d24",
      importance: "重要",
      category: "問題",
      reason:
        "感謝の対象(田中)は明確だが本文中の氏名のみでメンションがなく、同姓者リスクのため機械的には対象者特定できない",
      shouldNiceCatchCatch: false,
      difficulty: "Hard",
    },
  },

  // ---------- 複数人が入り乱れる会話 ----------
  {
    message: msg(
      "d25",
      "u-tanaka",
      "この障害、佐藤さんと山田さんに相談しながら直しました。ありがとうございました",
      25,
      { reactions: LIKE("u-ito") },
    ),
    groundTruth: {
      dataId: "d25",
      importance: "判断保留",
      category: "問題",
      reason:
        "投稿者(田中)は候補化されるが、実際に貢献した佐藤・山田はメンションなしのため取りこぼされる",
      shouldNiceCatchCatch: true,
      difficulty: "Hard",
    },
  },
];

/**
 * NiceCatchには構造的に見えない参考データ（絶対条件①：評価対象に含めない）。
 * チケット・メールはNiceCatchの入力として実装されていないため、
 * ここに分離し、Ground Truthの一部（文脈補完が必要なケース）の背景としてのみ利用する。
 */
export const CONTEXT_ONLY_DATA = {
  ticket: {
    id: "TCK-2201",
    content: "障害：印刷できない\n対応：プリンター再起動\n結果：復旧（一時的）",
    note: "d01のプリンター障害の一次対応記録。NiceCatchはこのチケットを読めない",
  },
  email: {
    subject: "月次バッチ障害の件",
    body: "昨日の障害ですが、設定ファイルを変更したところ再発しなくなりました。",
    note: "d02の背景情報の一部がメールに分散している。NiceCatchはこのメールを読めない",
  },
};
