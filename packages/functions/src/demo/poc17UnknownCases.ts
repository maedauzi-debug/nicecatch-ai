/**
 * 第2.5次PoC Phase 5：新規未知ケース（最低50件、命令書7節）。
 *
 * 【方針】既存ケース（PoC-12・14・15・16）の単純な言い換えにしない。
 * 「今の実装では誤判定しそう」と考えられる、これまで検証していない切り口を狙う。
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";

export interface UnknownCase {
  id: string;
  /** 命令書7節のケース類型 */
  type: "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";
  label: string;
  message: ChatMessage;
  /** 表示されるべきか（medium以上）。判断保留の場合はnull */
  shouldBeDisplayed: boolean | null;
  rationale: string;
}

let counter = 0;
function msg(content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  counter += 1;
  return {
    id: `unk-${counter}`,
    createdDateTime: "2026-08-01T09:00:00Z",
    messageType: "message",
    from: { user: { id: "u-poster", displayName: "投稿者" } },
    body: { content, contentType: extra.mentions ? "html" : "text" },
    reactions: extra.reactions ?? [{ reactionType: "like", user: { user: { id: "u-reactor" } } }],
    ...extra,
  } as ChatMessage;
}

export const unknownCases: UnknownCase[] = [
  // ============ A：単なる返答 ============
  {
    id: "U01",
    type: "A",
    label: "スタンプ的な短答",
    message: msg("そうします"),
    shouldBeDisplayed: false,
    rationale: "内容のない返答",
  },
  {
    id: "U02",
    type: "A",
    label: "既読の意思表示",
    message: msg("拝見しました"),
    shouldBeDisplayed: false,
    rationale: "「見ました」の敬語変化版。既存パターンに一致しない可能性",
  },
  {
    id: "U03",
    type: "A",
    label: "肯定のみの短答",
    message: msg("それで問題ありません"),
    shouldBeDisplayed: false,
    rationale: "承認のみで行動を伴わない",
  },
  {
    id: "U04",
    type: "A",
    label: "感謝＋内容なし（丁寧語変化）",
    message: msg("誠にありがとうございました"),
    shouldBeDisplayed: false,
    rationale: "感謝キーワードの丁寧語バリエーション",
  },
  {
    id: "U05",
    type: "A",
    label: "スタンプ代わりの一言",
    message: msg("👍で失礼します", { reactions: [] }),
    shouldBeDisplayed: false,
    rationale: "絵文字を文字として書いた場合の挙動",
  },
  {
    id: "U06",
    type: "A",
    label: "相槌の連続",
    message: msg("なるほど、たしかに、そうですね"),
    shouldBeDisplayed: false,
    rationale: "相槌を3つ並べても実質的な内容は増えない",
  },
  {
    id: "U44",
    type: "A",
    label: "同意＋称賛（人物評価のみ）",
    message: msg("さすが田中さんですね"),
    shouldBeDisplayed: false,
    rationale: "人物への称賛のみで具体的行動が書かれていない",
  },

  // ============ B：実際の成果（見落としがちな表現） ============
  {
    id: "U07",
    type: "B",
    label: "カタカナ動詞での成果報告",
    message: msg("バッチ処理をリファクタリングしました"),
    shouldBeDisplayed: true,
    rationale: "カタカナ動詞（リファクタリング）を含む改善報告",
  },
  {
    id: "U08",
    type: "B",
    label: "受動態での成果報告",
    message: msg("原因が特定され、修正が完了しました"),
    shouldBeDisplayed: true,
    rationale: "受動態は主語が省略されがち",
  },
  {
    id: "U09",
    type: "B",
    label: "定量的成果を含む報告",
    message: msg("処理時間を半分に短縮しました"),
    shouldBeDisplayed: true,
    rationale: "「短縮」は既存パターンにない動詞",
  },
  {
    id: "U10",
    type: "B",
    label: "監視・検知系の成果",
    message: msg("異常を検知する仕組みを構築しました"),
    shouldBeDisplayed: true,
    rationale: "「構築」は既存パターンにない動詞",
  },
  {
    id: "U11",
    type: "B",
    label: "ドキュメント整備の成果",
    message: msg("運用手順をWikiに移行しました"),
    shouldBeDisplayed: true,
    rationale: "「移行」は既存パターンにない動詞",
  },
  {
    id: "U12",
    type: "B",
    label: "テスト系の成果",
    message: msg("単体テストのカバレッジを引き上げました"),
    shouldBeDisplayed: true,
    rationale: "「引き上げ」は既存パターンにない表現",
  },
  {
    id: "U13",
    type: "B",
    label: "権限・セキュリティ系の成果",
    message: msg("不要なアクセス権を棚卸しして削除しました"),
    shouldBeDisplayed: true,
    rationale: "「棚卸し」＋「削除しました」の複合",
  },
  {
    id: "U45",
    type: "B",
    label: "予防的な対応の報告",
    message: msg("将来の障害を防ぐため、監視項目を追加しました"),
    shouldBeDisplayed: true,
    rationale: "予防的対応の報告",
  },
  {
    id: "U50",
    type: "B",
    label: "複数の成果を並列で報告",
    message: msg("原因調査、修正、テストまで一通り完了しました"),
    shouldBeDisplayed: true,
    rationale: "複数の完了表現が並列。冗長だが実質的な内容は十分",
  },

  // ============ C：未来予告（誤って拾ってはいけない） ============
  {
    id: "U14",
    type: "C",
    label: "予定の宣言",
    message: msg("来週までに対応します"),
    shouldBeDisplayed: false,
    rationale: "未来形。まだ何もしていない",
  },
  {
    id: "U15",
    type: "C",
    label: "検討の意思表示",
    message: msg("これから調査を始めます"),
    shouldBeDisplayed: false,
    rationale: "着手の宣言のみ",
  },
  {
    id: "U16",
    type: "C",
    label: "翌日対応の予告",
    message: msg("明日修正する予定です"),
    shouldBeDisplayed: false,
    rationale: "予定であり実施ではない",
  },
  {
    id: "U17",
    type: "C",
    label: "計画段階の共有",
    message: msg("対応方針を検討中です"),
    shouldBeDisplayed: false,
    rationale: "検討中＝未完了",
  },
  {
    id: "U18",
    type: "C",
    label: "確認予定の共有",
    message: msg("後ほど確認いたします"),
    shouldBeDisplayed: false,
    rationale: "予告の敬語表現違い",
  },
  {
    id: "U19",
    type: "C",
    label: "着手宣言＋完了語が紛れる",
    message: msg("これから対応完了を目指します"),
    shouldBeDisplayed: false,
    rationale: "「完了」を含むが文全体は未来の意思表示。文全体判断の試金石",
  },
  {
    id: "U46",
    type: "C",
    label: "他者への作業依頼（未来）",
    message: msg("この件、佐藤さんに来週対応してもらいます"),
    shouldBeDisplayed: false,
    rationale: "投稿者ではなく佐藤への今後の依頼。未来形でもある",
  },

  // ============ D：第三者の成果 ============
  {
    id: "U20",
    type: "D",
    label: "担当が変わった経緯の報告",
    message: msg("この件は最終的に佐藤さんが対応しました"),
    shouldBeDisplayed: false,
    rationale: "「最終的に」という前置きを伴う第三者帰属",
  },
  {
    id: "U21",
    type: "D",
    label: "第三者への感謝＋詳細説明",
    message: msg("鈴木さんが夜遅くまで残って原因を特定してくれました。頭が下がります"),
    shouldBeDisplayed: false,
    rationale: "長文で第三者の功績を詳述するケース",
  },
  {
    id: "U22",
    type: "D",
    label: "敬称なしの第三者言及",
    message: msg("田中が対応してくれたので助かりました"),
    shouldBeDisplayed: null,
    rationale: "「さん」抜きの呼び捨て。敬称ベースの検出パターンをすり抜ける可能性",
  },
  {
    id: "U23",
    type: "D",
    label: "役職での第三者言及",
    message: msg("課長が対応してくれました"),
    shouldBeDisplayed: null,
    rationale: "氏名ではなく役職での言及。「さん」パターンに一致しない",
  },
  {
    id: "U47",
    type: "D",
    label: "第三者の失敗を報告",
    message: msg("田中さんの対応でかえって悪化しました"),
    shouldBeDisplayed: false,
    rationale: "第三者の対応が悪化を招いたという否定的報告",
  },

  // ============ E：自己成果＋第三者言及（誤って抑制してはいけない） ============
  {
    id: "U24",
    type: "E",
    label: "相談を受けての自己対応（語順違い）",
    message: msg("設定を変更して復旧させました。田中さんに相談したおかげです"),
    shouldBeDisplayed: true,
    rationale: "行動が先、第三者言及が後という語順違い",
  },
  {
    id: "U25",
    type: "E",
    label: "レビュー後の自己対応",
    message: msg("佐藤さんにレビューしてもらった上で、私がリリースしました"),
    shouldBeDisplayed: true,
    rationale: "「私が」がありレビューは第三者",
  },
  {
    id: "U26",
    type: "E",
    label: "複数の助言者",
    message: msg("田中さんと鈴木さんに相談しながら、自分で修正しました"),
    shouldBeDisplayed: true,
    rationale: "助言者が複数でも「自分で」があれば投稿者の成果",
  },
  {
    id: "U27",
    type: "E",
    label: "間接的な自己申告",
    message: msg("先輩のアドバイスを踏まえて対応を完了しました"),
    shouldBeDisplayed: true,
    rationale: "「私が」の明示がないが投稿者自身が完了させた文脈",
  },
  {
    id: "U48",
    type: "E",
    label: "指摘を受けた上での自己修正",
    message: msg("レビューで指摘を受けたので、私が該当箇所を直しました"),
    shouldBeDisplayed: true,
    rationale: "指摘者への言及があるが「私が」で自己修正が明確",
  },

  // ============ F：共同成果（帰属先が曖昧） ============
  {
    id: "U28",
    type: "F",
    label: "対等な共同作業",
    message: msg("田中さんと二人三脚で復旧させました"),
    shouldBeDisplayed: null,
    rationale: "比喩表現での共同作業。投稿者も行動主体に含まれる",
  },
  {
    id: "U29",
    type: "F",
    label: "役割分担の共同作業",
    message: msg("鈴木さんが調査、私が修正を担当しました"),
    shouldBeDisplayed: true,
    rationale: "役割分担が明示され、投稿者の担当（修正）が明確",
  },
  {
    id: "U30",
    type: "F",
    label: "チーム全体の成果",
    message: msg("チーム一丸となって障害対応を完了しました"),
    shouldBeDisplayed: null,
    rationale: "投稿者個人の成果と言えるか判断が分かれる",
  },

  // ============ G：第三者に依頼しただけ ============
  {
    id: "U31",
    type: "G",
    label: "依頼して完了した報告",
    message: msg("田中さんに対応をお願いして、無事完了しました"),
    shouldBeDisplayed: false,
    rationale: "投稿者は依頼しただけで実作業は田中",
  },
  {
    id: "U32",
    type: "G",
    label: "確認依頼の完了報告",
    message: msg("鈴木さんに確認をお願いした結果、問題ないとのことでした"),
    shouldBeDisplayed: false,
    rationale: "依頼＋伝聞。投稿者の成果ではない",
  },
  {
    id: "U33",
    type: "G",
    label: "エスカレーション報告",
    message: msg("この件は田中さんにエスカレーションしました"),
    shouldBeDisplayed: false,
    rationale: "「エスカレーション」は依頼の一種",
  },

  // ============ H：曖昧な表現 ============
  {
    id: "U34",
    type: "H",
    label: "自信のない完了報告",
    message: msg("なんとか直りました"),
    shouldBeDisplayed: null,
    rationale: "口語的で曖昧だが完了はしている",
  },
  {
    id: "U35",
    type: "H",
    label: "不確実性を含む報告",
    message: msg("たぶん解決したと思います"),
    shouldBeDisplayed: null,
    rationale: "「たぶん」という推測表現を伴う完了報告",
  },
  {
    id: "U36",
    type: "H",
    label: "条件付きの完了",
    message: msg("問題なさそうです、様子を見ます"),
    shouldBeDisplayed: null,
    rationale: "完了とも未完了とも取れる曖昧な状態報告",
  },
  {
    id: "U37",
    type: "H",
    label: "対応できたという婉曲表現",
    message: msg("なんとか対応できました"),
    shouldBeDisplayed: true,
    rationale: "「対応できました」は婉曲だが完了を示す",
  },
  {
    id: "U38",
    type: "H",
    label: "自己評価を伴う曖昧な報告",
    message: msg("我ながらうまく直せた気がします"),
    shouldBeDisplayed: null,
    rationale: "自己評価的な言い回しで確信度が低い",
  },
  {
    id: "U39",
    type: "H",
    label: "英語混じりの完了報告",
    message: msg("バグをfixしました"),
    shouldBeDisplayed: null,
    rationale: "英語動詞（fix）と日本語完了表現の混在",
  },
  {
    id: "U40",
    type: "H",
    label: "略語＋短い完了報告",
    message: msg("DB周りの設定変更、完了です"),
    shouldBeDisplayed: true,
    rationale: "「完了です」だが具体的内容が前置されている",
  },
  {
    id: "U41",
    type: "H",
    label: "箇条書き形式の報告",
    message: msg("・原因調査完了\n・修正完了\n・デプロイ完了"),
    shouldBeDisplayed: true,
    rationale: "箇条書き形式で改行を含む",
  },
  {
    id: "U42",
    type: "H",
    label: "絵文字付きの完了報告",
    message: msg("原因を特定して修正しました🎉"),
    shouldBeDisplayed: true,
    rationale: "絵文字が完了表現の直後にある",
  },
  {
    id: "U43",
    type: "H",
    label: "疑問形での完了報告",
    message: msg("修正しましたが、これでいいでしょうか？"),
    shouldBeDisplayed: true,
    rationale: "完了報告＋疑問形の混在",
  },
  {
    id: "U49",
    type: "H",
    label: "長文の中に完了報告が埋もれる",
    message: msg(
      "色々あって大変でしたが、最終的には設定を変更して解決しました。皆さんのおかげです",
    ),
    shouldBeDisplayed: true,
    rationale: "長文の前置きの後に完了報告が来る",
  },
];
