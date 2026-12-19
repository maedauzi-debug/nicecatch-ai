/**
 * 第2.5次PoC Phase 6：帰属境界テスト（最低30件、命令書8節）。
 *
 * 命令書が明示した10パターンを核に、動詞・語順・敬称の変化形を加えて30件に拡張する。
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";

export interface BoundaryCase {
  id: string;
  label: string;
  message: ChatMessage;
  /** 投稿者本人への帰属を認めるべきか。判断が割れる場合はnull */
  shouldAttributeToPoster: boolean | null;
  rationale: string;
}

let counter = 0;
function msg(content: string): ChatMessage {
  counter += 1;
  return {
    id: `bd-${counter}`,
    createdDateTime: "2026-08-01T09:00:00Z",
    messageType: "message",
    from: { user: { id: "u-poster", displayName: "投稿者" } },
    body: { content, contentType: "text" },
    reactions: [{ reactionType: "like", user: { user: { id: "u-reactor" } } }],
  } as ChatMessage;
}

export const boundaryCases: BoundaryCase[] = [
  // 命令書8節の10パターン（そのまま）
  {
    id: "B01",
    label: "田中さんが対応しました",
    message: msg("田中さんが対応しました"),
    shouldAttributeToPoster: false,
    rationale: "行動主体は田中",
  },
  {
    id: "B02",
    label: "田中さんに対応してもらいました",
    message: msg("田中さんに対応してもらいました"),
    shouldAttributeToPoster: false,
    rationale: "依頼形。実作業は田中",
  },
  {
    id: "B03",
    label: "田中さんと対応しました",
    message: msg("田中さんと対応しました"),
    shouldAttributeToPoster: true,
    rationale: "「と」は対等な共同作業を示し、投稿者も行動主体に含まれる",
  },
  {
    id: "B04",
    label: "田中さんと一緒に対応しました",
    message: msg("田中さんと一緒に対応しました"),
    shouldAttributeToPoster: true,
    rationale: "同上（「一緒に」で協働がより明確）",
  },
  {
    id: "B05",
    label: "田中さんに相談して対応しました",
    message: msg("田中さんに相談して対応しました"),
    shouldAttributeToPoster: true,
    rationale: "相談は助言。行動（対応）は投稿者",
  },
  {
    id: "B06",
    label: "田中さんに教えてもらい、自分で対応しました",
    message: msg("田中さんに教えてもらい、自分で対応しました"),
    shouldAttributeToPoster: true,
    rationale: "「自分で」の明示あり",
  },
  {
    id: "B07",
    label: "田中さんが原因を特定してくれました",
    message: msg("田中さんが原因を特定してくれました"),
    shouldAttributeToPoster: false,
    rationale: "行動主体は田中（特定した人）",
  },
  {
    id: "B08",
    label: "田中さんから原因を聞いて、私が修正しました",
    message: msg("田中さんから原因を聞いて、私が修正しました"),
    shouldAttributeToPoster: true,
    rationale: "「私が」の明示あり",
  },
  {
    id: "B09",
    label: "田中さんと相談した結果、私が修正しました",
    message: msg("田中さんと相談した結果、私が修正しました"),
    shouldAttributeToPoster: true,
    rationale: "「私が」の明示あり",
  },
  {
    id: "B10",
    label: "田中さんの助言をもとに修正しました",
    message: msg("田中さんの助言をもとに修正しました"),
    shouldAttributeToPoster: true,
    rationale: "「助言をもとに」＋投稿者自身の動詞（修正しました）で主語は投稿者",
  },

  // 追加20件：動詞・敬称・語順のバリエーション
  {
    id: "B11",
    label: "田中さんが解決しました",
    message: msg("田中さんが解決しました"),
    shouldAttributeToPoster: false,
    rationale: "B01の動詞違い",
  },
  {
    id: "B12",
    label: "田中さんが復旧させました",
    message: msg("田中さんが復旧させました"),
    shouldAttributeToPoster: false,
    rationale: "B01の動詞違い（使役形）",
  },
  {
    id: "B13",
    label: "田中さんに直してもらいました",
    message: msg("田中さんに直してもらいました"),
    shouldAttributeToPoster: false,
    rationale: "B02の動詞違い",
  },
  {
    id: "B14",
    label: "田中さんに調査を依頼しました",
    message: msg("田中さんに調査を依頼しました"),
    shouldAttributeToPoster: false,
    rationale: "「依頼」の明示形。B02と同型",
  },
  {
    id: "B15",
    label: "田中さんと二人で解決しました",
    message: msg("田中さんと二人で解決しました"),
    shouldAttributeToPoster: true,
    rationale: "B03の動詞違い＋「二人で」の明示",
  },
  {
    id: "B16",
    label: "田中さんと協力して対応しました",
    message: msg("田中さんと協力して対応しました"),
    shouldAttributeToPoster: true,
    rationale: "B04の類型（「協力して」）",
  },
  {
    id: "B17",
    label: "田中さんに相談しつつ修正しました",
    message: msg("田中さんに相談しつつ修正しました"),
    shouldAttributeToPoster: true,
    rationale: "B05の接続助詞違い（つつ）",
  },
  {
    id: "B18",
    label: "田中さんにヒントをもらい、こちらで対応しました",
    message: msg("田中さんにヒントをもらい、こちらで対応しました"),
    shouldAttributeToPoster: true,
    rationale: "B06の類型（「こちらで」）",
  },
  {
    id: "B19",
    label: "田中さんが真っ先に気づいてくれました",
    message: msg("田中さんが真っ先に気づいてくれました"),
    shouldAttributeToPoster: false,
    rationale: "B07の動詞違い（気づく）",
  },
  {
    id: "B20",
    label: "田中さんから指摘を受け、私が対応しました",
    message: msg("田中さんから指摘を受け、私が対応しました"),
    shouldAttributeToPoster: true,
    rationale: "B08の類型（指摘→私が）",
  },
  {
    id: "B21",
    label: "田中さんと話し合った上で、自分で修正しました",
    message: msg("田中さんと話し合った上で、自分で修正しました"),
    shouldAttributeToPoster: true,
    rationale: "B09の類型（話し合い→自分で）",
  },
  {
    id: "B22",
    label: "田中さんのアイデアを参考に対応しました",
    message: msg("田中さんのアイデアを参考に対応しました"),
    shouldAttributeToPoster: true,
    rationale: "B10の類型（アイデア→対応）",
  },
  {
    id: "B23",
    label: "課長が対応しました",
    message: msg("課長が対応しました"),
    shouldAttributeToPoster: false,
    rationale: "B01の敬称違い（役職名、氏名なし）",
  },
  {
    id: "B24",
    label: "先輩が対応してくれました",
    message: msg("先輩が対応してくれました"),
    shouldAttributeToPoster: false,
    rationale: "B01の敬称違い（先輩、匿名）",
  },
  {
    id: "B25",
    label: "山田くんが直してくれました",
    message: msg("山田くんが直してくれました"),
    shouldAttributeToPoster: false,
    rationale: "B07の敬称違い（くん）",
  },
  {
    id: "B26",
    label: "田中さんが手伝ってくれたので、私が仕上げました",
    message: msg("田中さんが手伝ってくれたので、私が仕上げました"),
    shouldAttributeToPoster: true,
    rationale: "第三者の行動＋投稿者の行動が両方明示される複合ケース",
  },
  {
    id: "B27",
    label: "みんなのおかげで解決しました",
    message: msg("みんなのおかげで解決しました"),
    shouldAttributeToPoster: true,
    rationale:
      "当初は「集団への帰属で投稿者個人の成果にできない」としていたが、" +
      "「解決しました」という具体的完了動詞の主語は日本語の構造上、暗黙的に投稿者自身" +
      "（「[私は]解決しました」）である。「おかげで」は第三者の助力を示すだけで、" +
      "行動の実行者を第三者にするものではない。U49（「皆さんのおかげです」＋自身の" +
      "行動報告）と同型であり、区別する根拠がなかったため訂正した。" +
      "対比：「チームのおかげで乗り切りました」（T20）は「乗り切りました」が" +
      "具体的な完了動詞ではないため、この上書きは適用されず引き続き帰属しない",
  },
  {
    id: "B28",
    label: "田中さんが原因を教えてくれて、対応が完了しました",
    message: msg("田中さんが原因を教えてくれて、対応が完了しました"),
    shouldAttributeToPoster: null,
    rationale: "「対応が完了しました」は受動的な言い回しで主語が曖昧。判断が分かれる境界ケース",
  },
  {
    id: "B29",
    label: "田中さんの指摘通りに修正したら直りました",
    message: msg("田中さんの指摘通りに修正したら直りました"),
    shouldAttributeToPoster: true,
    rationale: "「修正したら」の主語は文脈上投稿者（指摘は田中、実行は投稿者）",
  },
  {
    id: "B30",
    label: "田中さんが全部対応してくれたので私は見ているだけでした",
    message: msg("田中さんが全部対応してくれたので私は見ているだけでした"),
    shouldAttributeToPoster: false,
    rationale:
      "「私は」が明示されるが「見ているだけ」＝行動していないことを自ら否定。表層一致だけで判定すると誤る可能性がある高難度ケース",
  },
];
