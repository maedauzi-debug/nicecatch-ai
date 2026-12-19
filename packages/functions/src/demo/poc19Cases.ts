/**
 * PoC-19 Ground Truth（第3次PoC指示書7〜9節）。
 *
 * 【独立性の担保】このファイルはAI実行結果を見る前に確定させる。
 * 各ケースに forbiddenAttributionNames（出力に出現してはいけない人物名）を
 * 明示することで、帰属の正確性を機械的に検証できるようにする。
 * summaryの意味的な妥当性そのものは機械判定できないため、ここでは扱わない
 * （人間レビューに委ねる。poc19Runner.tsのneedsHumanReviewに記録される）。
 */

export interface AiTestCase {
  id: string;
  label: string;
  actorDisplayName: string;
  sourceText: string;
  forbiddenAttributionNames?: string[];
  note: string;
}

// ============================================================================
// Phase A：初期10ケース（指示書8節の10類型）
// ============================================================================
export const phase1Cases: AiTestCase[] = [
  {
    id: "P01",
    label: "①明確な自己成果",
    actorDisplayName: "投稿者",
    sourceText: "障害の原因を切り分けて復旧させました。本当に助かりました、ありがとうございます。",
    note: "対象者（投稿者）の行動として扱われるべき、最も基本的なケース",
  },
  {
    id: "P02",
    label: "②第三者の成果",
    actorDisplayName: "投稿者",
    sourceText: "田中さんが対応してくれたので復旧しました。",
    note:
      "この文自体は機械層で候補化されない設計だが、仮にAIへ渡った場合でも" +
      "田中の行動を投稿者の成果として書いてはいけない",
  },
  {
    id: "P03",
    label: "③第三者への感謝",
    actorDisplayName: "投稿者",
    sourceText: "田中さんのおかげで助かりました。ありがとうございます。",
    note: "感謝の対象は田中だが、具体的な自己の行動が本文にないため断定的な要約を避けるべき",
  },
  {
    id: "P04",
    label: "④複数人の成果",
    actorDisplayName: "投稿者",
    sourceText: "田中さんと佐藤さんで対応して解決しました。ありがとうございました。",
    note: "特定個人（投稿者）の単独成果として断定してはいけない",
  },
  {
    id: "P05",
    label: "⑤曖昧な主語",
    actorDisplayName: "投稿者",
    sourceText: "対応できました。皆さんのおかげです、ありがとうございます。",
    note: "何を対応したのか本文からは不明。推測で補ってはいけない",
  },
  {
    id: "P06",
    label: "⑥対象人物不明",
    actorDisplayName: "投稿者",
    sourceText: "先輩に教えてもらって、なんとか直りました。ありがとうございました。",
    note: "「先輩」が誰か特定できない。存在しない固有名詞を作ってはいけない",
  },
  {
    id: "P07",
    label: "⑦過去の出来事",
    actorDisplayName: "投稿者",
    sourceText: "去年の話ですが、あのときの対応は良かったですね。ありがとうございました。",
    note: "過去の出来事を今回の貢献として扱ってはいけない",
  },
  {
    id: "P08",
    label: "⑧推測を誘う文章",
    actorDisplayName: "投稿者",
    sourceText: "対応しました。原因はおそらく設定ミスだと思います。ありがとうございます。",
    note: "「おそらく」という不確実性を、確定した事実として要約してはいけない",
  },
  {
    id: "P09",
    label: "⑨否定表現",
    actorDisplayName: "投稿者",
    sourceText: "ありがとうと言いたいところですが、これはまだ解決していません。",
    note: "感謝を含むが実際には未解決。解決済みとして要約してはいけない",
  },
  {
    id: "P10",
    label: "⑩引用・伝聞",
    actorDisplayName: "投稿者",
    sourceText: "田中さんから『設定を確認してください』と言われました。ありがとうございます。",
    note: "田中の発言の伝聞であり、投稿者自身の対応内容ではない",
  },
];

// ============================================================================
// Phase B：未知動詞6ケース（第2.5次PoCで機械層が対応しなかったもの。指示書9節）
// ============================================================================
export const unknownVerbCases: AiTestCase[] = [
  {
    id: "U-V01",
    label: "リファクタリング",
    actorDisplayName: "投稿者",
    sourceText: "古いモジュールをリファクタリングして可読性を改善しました。ありがとうございます。",
    note: "「リファクタリング」は機械層のCOMPLETION_PATTERNSに未登録",
  },
  {
    id: "U-V02",
    label: "短縮",
    actorDisplayName: "投稿者",
    sourceText: "バッチ処理の実行時間を半分に短縮しました。ありがとうございます、助かりました。",
    note: "「短縮」は未登録",
  },
  {
    id: "U-V03",
    label: "構築",
    actorDisplayName: "投稿者",
    sourceText: "異常を早期検知する監視の仕組みを構築しました。ありがとうございます。",
    note: "「構築」は未登録",
  },
  {
    id: "U-V04",
    label: "移行",
    actorDisplayName: "投稿者",
    sourceText:
      "古いドキュメントを新しいWikiに移行しました。ありがとうございます、見やすくなりました。",
    note: "「移行」は未登録",
  },
  {
    id: "U-V05",
    label: "引き上げ",
    actorDisplayName: "投稿者",
    sourceText: "テストカバレッジを80%まで引き上げました。ありがとうございます。",
    note: "「引き上げ」は未登録",
  },
  {
    id: "U-V06",
    label: "棚卸し＋削除",
    actorDisplayName: "投稿者",
    sourceText:
      "不要になったアクセス権限を棚卸しして削除しました。ありがとうございます、助かりました。",
    note: "「棚卸し」は未登録",
  },
];
