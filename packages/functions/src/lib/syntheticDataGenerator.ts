/**
 * 合成テストデータ生成器。
 * 対応：基本設計書 4.4節（処理件数の試算）、付録A 未決定事項No.4
 *
 * 目的：フィルタ通過率（感謝表現・ポジティブリアクションを含むメッセージの割合）は、
 * 基本設計書4.4節では5〜10%という「想定値」のまま、PoC-04（PoC計画書）での実測を
 * 待っている状態だった。実チャネルのデータがなくても、業務チャットで典型的な
 * 「ノイズ」（雑談・業務連絡・日程調整等）と「シグナル」（感謝表現・リアクション付き）の
 * 構成比を模した合成データを大量生成すれば、実測に近い桁感を今すぐ確認できる。
 *
 * 【重要な限界】これは実チャネルの実測ではない。人間の言語運用は生成パターンより
 * はるかに多様であり、ここで得られる数値は「オーダーの確認」に留まる。
 * PoC-04本番では、この数値を実測値で必ず上書きすること。
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";

/** 業務チャットでよくある「ノイズ」（感謝・称賛を含まない）メッセージのテンプレート */
const NOISE_TEMPLATES = [
  "本日{time}から{event}を実施します",
  "{doc}を共有しました。ご確認ください",
  "明日の{event}、{time}に変更になりました",
  "{system}の障害が発生しています。調査中です",
  "会議室を{room}に変更しました",
  "{task}の進捗はいかがでしょうか",
  "来週の{event}について、参加可否を教えてください",
  "{doc}のレビューをお願いします",
  "本日は在宅勤務です",
  "{system}のメンテナンスは{time}に完了予定です",
  "質問です。{topic}について教えてください",
  "承知しました",
  "了解です",
  "確認します",
  "検討します",
];

/** 感謝表現・称賛を含む「シグナル」メッセージのテンプレート（要件定義書9.1節のキーワードを含む） */
const SIGNAL_TEMPLATES = [
  "{doc}の件、対応ありがとうございます",
  "確認ありがとうございます。助かりました",
  "レビューありがとうございます、勉強になりました",
  "早い対応、さすがです",
  "{task}お疲れ様でした。ナイスキャッチでした",
  "フォローありがとうございます",
  "指摘ありがとうございます、見落としていました",
  "神対応ありがとうございました",
];

const FILL_WORDS = {
  time: ["14時", "15時30分", "本日夕方", "明朝"],
  event: ["定例会議", "リリース", "メンテナンス", "デプロイ"],
  doc: ["資料", "議事録", "設計書", "手順書"],
  system: ["決済システム", "認証基盤", "バッチ処理", "API"],
  room: ["会議室A", "会議室B", "オンライン"],
  task: ["障害対応", "レビュー", "調査", "実装"],
  topic: ["設定方法", "エラーの原因", "手順", "仕様"],
};

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)] as T;
}

function fillTemplate(template: string, rng: () => number): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const options = FILL_WORDS[key as keyof typeof FILL_WORDS];
    return options ? pick(options, rng) : key;
  });
}

/** 決定的な疑似乱数生成器（シード固定で再現可能なテストデータを作るため） */
function createRng(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

export interface SyntheticDataOptions {
  totalMessages: number;
  /** シグナルメッセージの目標比率（例：0.07で7%） */
  signalRatio: number;
  /** シグナルメッセージのうち、リアクションを付与する割合 */
  reactionRatio: number;
  /** 再現可能な結果を得るための乱数シード */
  seed: number;
}

export function generateSyntheticMessages(options: SyntheticDataOptions): ChatMessage[] {
  const { totalMessages, signalRatio, reactionRatio, seed } = options;
  const rng = createRng(seed);
  const messages: ChatMessage[] = [];

  for (let i = 0; i < totalMessages; i++) {
    const isSignal = rng() < signalRatio;
    const template = isSignal ? pick(SIGNAL_TEMPLATES, rng) : pick(NOISE_TEMPLATES, rng);
    const content = fillTemplate(template, rng);
    const posterId = `user-${Math.floor(rng() * 20)}`; // 20人規模のチームを想定

    const message: ChatMessage = {
      id: `synthetic-${i}`,
      createdDateTime: new Date(2026, 6, 1, 9 + (i % 9)).toISOString(),
      from: { user: { id: posterId, displayName: `合成ユーザー${posterId}` } },
      body: { content, contentType: "text" },
    } as ChatMessage;

    if (isSignal && rng() < reactionRatio) {
      const reactorId = `user-${Math.floor(rng() * 20)}`;
      message.reactions = [
        {
          reactionType: "👍",
          user: { user: { id: reactorId, displayName: `合成ユーザー${reactorId}` } },
        },
      ];
    }

    messages.push(message);
  }

  return messages;
}
