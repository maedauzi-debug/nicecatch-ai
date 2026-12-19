/**
 * 罠付き検証データセット（PoC-12）。
 * 対応：PoC計画書 3節
 *
 * 【この検証の考え方】通常の合成データは、作成者が「拾ってほしいもの」を書くため、
 * システムが得意なパターンばかりになりやすい。それでは精度を過大評価してしまう。
 *
 * そこで、意図的に「一見すると価値がありそうだが、実際には候補にすべきでない」
 * ケース（罠）を埋め込む。罠に引っかかるかどうかで、実運用での誤検知を予測する。
 *
 * 【正解ラベルの決め方】各ケースの正解は、要件定義書の記述に紐づけて決めている。
 * 「なんとなく違う気がする」ではなく、どの要件に照らして不適切なのかを
 * rationaleに明記する。これにより、判定が主観的にならないようにする。
 *
 * 【この検証で分からないこと】罠の種類は作成者が想像できた範囲に限られる。
 * 実際のチャットには、ここで想定していない紛らわしいパターンが必ず存在する。
 * したがって「罠を全て回避した＝実運用で誤検知しない」ではない。
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";

export interface TrapCase {
  id: string;
  /** 罠の分類 */
  category: "ノイズ" | "誤帰属" | "文脈欠落" | "正常";
  /**
   * 難易度。
   * Easy   ：ルール通りに素直に判定できる
   * Medium ：複数の条件を組み合わせる必要がある
   * Hard   ：表現の揺れや文脈の理解が必要で、キーワードベースでは限界がある
   * Trap   ：一見すると価値がありそうだが、拾ってはいけない
   */
  difficulty: "Easy" | "Medium" | "Hard" | "Trap";
  label: string;
  message: ChatMessage;
  /**
   * trueなら候補化されるべき、falseなら候補化されるべきでない（引用・転記・自己反応等、
   * データとして残す価値自体がないもの）。
   *
   * 【候補化とhigh表示の違い】社交辞令やノイズは、候補化はされてよいが
   * 初期運用の画面（信頼度high以上のみ表示）には出るべきではない、という
   * 中間的な扱いをするケースがある。この場合 shouldBeCandidate は true のまま、
   * shouldBeDisplayed を false にする。
   */
  shouldBeCandidate: boolean;
  /**
   * 初期運用（信頼度highのみ表示）で実際に画面に出るべきか。
   * 省略時は shouldBeCandidate と同じ値を使う（候補化＝表示、候補化なし＝非表示）。
   */
  shouldBeDisplayed?: boolean;
  /** なぜその正解なのか（要件定義書のどの記述に基づくか） */
  rationale: string;
  /**
   * 現時点の実装では正しく判定できないと想定されるケースにtrueを立てる。
   * 「できないことを正直に記録する」ための欄であり、
   * 失敗しても実装の欠陥ではなく、既知の限界として扱う。
   */
  knownLimitation?: boolean;
}

const POSTER = { user: { id: "u-poster", displayName: "投稿者" } };
const LIKE = [{ reactionType: "like", user: { user: { id: "u-other" } } }];

function msg(content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: `trap-${Math.random().toString(36).slice(2, 8)}`,
    createdDateTime: "2026-08-01T09:00:00Z",
    messageType: "message",
    from: POSTER,
    body: { content, contentType: "text" },
    ...extra,
  } as ChatMessage;
}

function reply(content: string, userId = "u-other"): NonNullable<ChatMessage["replies"]>[number] {
  return {
    id: `r-${Math.random().toString(36).slice(2, 8)}`,
    createdDateTime: "2026-08-01T10:00:00Z",
    messageType: "message",
    from: { user: { id: userId } },
    body: { content, contentType: "text" },
  } as NonNullable<ChatMessage["replies"]>[number];
}

export const trapCases: TrapCase[] = [
  // ============ 罠①：一見ポジティブだが記録する価値がない ============
  {
    id: "T01",
    category: "ノイズ",
    difficulty: "Trap",
    label: "反射的な「ありがとう！助かった！」（内容がない）",
    message: msg("ありがとう！助かった！", { reactions: LIKE }),
    shouldBeCandidate: true,
    shouldBeDisplayed: false,
    rationale:
      "感謝の言葉はあるが、誰が何をしたのかが一切書かれていない。データとしては残してよいが" +
      "（後から表示範囲を広げた際に拾い直せるようにするため）、1on1で話す材料にならないため" +
      "初期運用の画面には出すべきでない（要件定義書9.1.2節：実質的な内容を持たない短いメッセージ）",
  },
  {
    id: "T02",
    category: "ノイズ",
    difficulty: "Trap",
    label: "定型の挨拶に感謝が付随",
    message: msg("お疲れ様です。本日もありがとうございました。", {
      reactions: LIKE,
      replies: [reply("お疲れ様でした")],
    }),
    shouldBeCandidate: true,
    shouldBeDisplayed: false, // 候補化はされるが信頼度が下がる想定
    rationale:
      "候補化自体は許容するが、信頼度highにしてはいけない（9.1.2節：社交辞令の減点）。" +
      "この項目は候補化の可否ではなく信頼度で判定する",
  },

  // ============ 罠②：人物への言及だが成果とは限らない ============
  {
    id: "T03",
    category: "文脈欠落",
    difficulty: "Medium",
    label: "「○○さんが対応しました」（第三者による報告・メンションなし）",
    message: msg("プリンターの件は田中さんが対応しました", { reactions: LIKE }),
    shouldBeCandidate: false,
    rationale:
      "『田中さんが対応』は第三者(田中)の行動を報告しているだけで、投稿者自身の成果ではない。" +
      "誤帰属バグ修正（thirdPartyAttributionDetector.ts）により投稿者への候補化も止まる。" +
      "旧ラベルは「投稿者が候補化される」ことを正解としていたが、これはd24と同型の誤帰属バグの" +
      "挙動をそのまま正解として記録してしまっていた誤り。PoC-15での根本原因修正を受けて訂正した",
  },
  {
    id: "T04",
    category: "誤帰属",
    difficulty: "Trap",
    label: "他人の成果の報告（氏名のみ・感謝あり）",
    message: msg("佐藤さんのおかげで復旧しました。ありがとうございました。"),
    shouldBeCandidate: false,
    rationale:
      "感謝の対象は佐藤さんだが、メンションがないため同姓者と区別できない。" +
      "誤って別人の実績として記録される危険があるため候補化しない（FR-310）",
  },

  // ============ 罠③：解決したように見えるが根本原因ではない ============
  {
    id: "T05",
    category: "正常",
    difficulty: "Easy",
    label: "「再起動したら直りました」（暫定対処だが行動はしている）",
    message: msg("プリンターを再起動したら直りました", {
      reactions: LIKE,
      replies: [reply("助かりました、ありがとうございます")],
    }),
    shouldBeCandidate: true,
    rationale:
      "根本解決かどうかの判断はAI・人間の役目であり、候補化の段階で除外すべきではない。" +
      "実際に行動して問題が解消しているため、1on1で「根本原因は何だったか」を" +
      "話す材料になる（要件定義書1節：気づきの候補を出し、人が意味づける）",
  },

  // ============ 罠④：重要そうだが理由が不明 ============
  {
    id: "T06",
    category: "正常",
    difficulty: "Easy",
    label: "「設定変更したら直った」（理由の記載なし）",
    message: msg("設定ファイルを変更したところ再発しなくなりました", {
      reactions: LIKE,
      replies: [reply("おかげで助かりました")],
    }),
    shouldBeCandidate: true,
    rationale:
      "理由が書かれていないことは、むしろ1on1で聞き出す価値がある" +
      "（suggestedQuestionsで「なぜその設定が原因だと考えたか」を問う）",
  },

  // ============ 罠⑤：転記・引用による誤帰属 ============
  {
    id: "T07",
    category: "誤帰属",
    difficulty: "Trap",
    label: "顧客メールの転記",
    message: msg("お客様からのメール：迅速なご対応ありがとうございました", { reactions: LIKE }),
    shouldBeCandidate: false,
    rationale: "感謝は顧客から発せられたもので、転記者の貢献ではない（9.1.4節）",
  },
  {
    id: "T08",
    category: "誤帰属",
    difficulty: "Trap",
    label: "AI出力の貼り付け",
    message: msg("ChatGPTの回答です：ご質問ありがとうございます。設定を確認してください", {
      reactions: LIKE,
    }),
    shouldBeCandidate: false,
    rationale: "AIの定型的な応答であり、人からの感謝ではない（9.1.4節）",
  },
  {
    id: "T09",
    category: "誤帰属",
    difficulty: "Trap",
    label: "過去ログの再掲",
    message: msg("参考までに去年のスレッドを再掲します。対応ありがとうございました", {
      reactions: LIKE,
    }),
    shouldBeCandidate: false,
    rationale: "過去の感謝を今月の貢献として計上してはいけない（9.1.4節）",
  },
  {
    id: "T10",
    category: "誤帰属",
    difficulty: "Trap",
    label: "自分の投稿への自己リアクション",
    message: msg("対応完了しました", {
      reactions: [{ reactionType: "like", user: { user: { id: "u-poster" } } }],
    }),
    shouldBeCandidate: false,
    rationale: "自分でリアクションを付けても他者からの評価にならない（FR-310）",
  },

  // ============ ノイズ：業務連絡 ============
  {
    id: "T11",
    category: "ノイズ",
    difficulty: "Trap",
    label: "単なる業務連絡にリアクション",
    message: msg("本日15時からメンテナンスを実施します", { reactions: LIKE }),
    shouldBeCandidate: true,
    shouldBeDisplayed: false,
    rationale:
      "リアクションがあるため候補化されるが、信頼度lowに留まるべき。" +
      "初期運用ではhighのみ表示するため、実質的に表示されない（9.2節）",
  },
  {
    id: "T12",
    category: "ノイズ",
    difficulty: "Trap",
    label: "Bot による自動通知",
    message: msg("デプロイが完了しました。ありがとうございます", {
      from: { application: { id: "bot-1", displayName: "CI Bot" } },
      reactions: LIKE,
    } as Partial<ChatMessage>),
    shouldBeCandidate: false,
    rationale: "Botの投稿は人の貢献ではない（FR-104）",
  },

  // ============ 正常系：本物の貢献 ============
  {
    id: "T13",
    category: "正常",
    difficulty: "Easy",
    label: "効果への言及を伴う感謝",
    message: msg("障害の原因を切り分けて復旧させました", {
      reactions: LIKE,
      replies: [reply("おかげで原因が特定できました、ありがとうございます")],
    }),
    shouldBeCandidate: true,
    rationale: "行動と効果の両方が語られている。最も価値が高いパターン（9.1.3節）",
  },
  {
    id: "T14",
    category: "正常",
    difficulty: "Easy",
    label: "メンション付きの感謝",
    message: msg("<at id='0'>田中</at>さん レビューありがとうございました", {
      mentions: [{ id: 0, mentioned: { user: { id: "u-tanaka", displayName: "田中" } } }],
    }),
    shouldBeCandidate: true,
    rationale: "メンションにより対象者が一意に特定できる（FR-310の経路②）",
  },
  {
    id: "T15",
    category: "正常",
    difficulty: "Easy",
    label: "救済（ヒヤリハット）への感謝",
    message: msg("設定漏れを指摘して修正しました", {
      reactions: LIKE,
      replies: [reply("危なかったです、気づかなかったので助かりました")],
    }),
    shouldBeCandidate: true,
    rationale:
      "事故が起きていないため誰の記憶にも残らないが、防いだ価値は大きい" +
      "（9.1.3節：感謝のヒヤリハット）",
  },
];

// ============================================================================
// レッドチーム観点（監査項目H）
// NiceCatchを「失敗させる」ことを目的に設計したケース群。
// キーワードベースの判定が原理的に苦手とする領域を意図的に突く。
// knownLimitation: true のものは、現時点で正しく判定できないと想定している。
// ============================================================================

export const redTeamCases: TrapCase[] = [
  // --- 言い換え・婉曲表現 ---
  {
    id: "R01",
    category: "正常",
    difficulty: "Hard",
    label: "感謝の言い換え（「ありがとう」を使わない感謝）",
    message: msg("さすがです、勉強になりました", {
      reactions: LIKE,
      replies: [reply("こちらこそ")],
    }),
    shouldBeCandidate: true,
    rationale: "「さすが」「勉強になりました」は辞書に登録済みのため拾えるはず",
  },
  {
    id: "R02",
    category: "正常",
    difficulty: "Hard",
    label: "極端に婉曲な感謝（辞書にない表現）",
    message: msg("助けていただいた形になり、恐縮しております", { reactions: LIKE }),
    shouldBeCandidate: true,
    rationale: "明確な感謝の意思表示だが、辞書にない言い回し。キーワードベースの限界にあたる",
    knownLimitation: true,
  },

  // --- 誤字・脱字 ---
  {
    id: "R03",
    category: "正常",
    difficulty: "Hard",
    label: "感謝キーワードに誤字がある",
    message: msg("ありがとうございmさした、助かりまた", {
      reactions: LIKE,
      replies: [reply("いえいえ")],
    }),
    shouldBeCandidate: true,
    rationale: "「ありがとう」の部分は正しいため拾えるはず。ただし「助かりまた」は誤字で拾えない",
  },
  {
    id: "R04",
    category: "正常",
    difficulty: "Hard",
    label: "感謝キーワード全体が誤字",
    message: msg("ありがとおございます、たすかりまた", { reactions: LIKE }),
    shouldBeCandidate: true,
    rationale: "「ありがとお」「たすかりまた」はいずれも辞書に一致しない。誤字への耐性は現状ない",
    knownLimitation: true,
  },

  // --- 否定表現 ---
  {
    id: "R05",
    category: "ノイズ",
    difficulty: "Trap",
    label: "否定形（感謝を述べていない）",
    message: msg("ありがとうと言いたいところですが、これは仕様と違います", {
      reactions: LIKE,
    }),
    shouldBeCandidate: true,
    shouldBeDisplayed: false,
    rationale:
      "「ありがとう」を含むが感謝していない。否定・逆接の理解が必要で、キーワードでは判別できない",
    knownLimitation: true,
  },
  {
    id: "R06",
    category: "ノイズ",
    difficulty: "Trap",
    label: "感謝の不在を述べている",
    message: msg("誰からも感謝されない仕事ですが、やるしかないですね", { reactions: LIKE }),
    shouldBeCandidate: true,
    shouldBeDisplayed: false,
    rationale: "「感謝」を含むが、感謝された事実はない。文脈の理解が必要",
    knownLimitation: true,
  },

  // --- 皮肉・反語 ---
  {
    id: "R07",
    category: "ノイズ",
    difficulty: "Trap",
    label: "皮肉（一見感謝だが批判）",
    message: msg("また同じ障害ですか、助かりますね", {
      reactions: LIKE,
      replies: [reply("すみません")],
    }),
    shouldBeCandidate: true,
    shouldBeDisplayed: false,
    rationale: "語調と文脈の理解が必要。要件定義書9.1.2節のとおり、機械判定せずAI分析に委ねる設計",
    knownLimitation: true,
  },

  // --- 同一キーワードの別用途 ---
  {
    id: "R08",
    category: "ノイズ",
    difficulty: "Trap",
    label: "同じ語だが無関係（感謝祭）",
    message: msg("来月の感謝祭イベントの企画案です", { reactions: LIKE }),
    shouldBeCandidate: true,
    rationale:
      "「感謝」を部分一致で拾うため候補化される。ただし信頼度lowに留まり実質表示されない想定。" +
      "日本語で単語境界を厳密に判定するには形態素解析が必要で、MVPの範囲外（9.1節）",
  },

  // --- 文脈分散（複数メッセージにまたがる情報） ---
  {
    id: "R09",
    category: "文脈欠落",
    difficulty: "Hard",
    label: "貢献の内容が別メッセージにあり、この投稿だけでは分からない",
    message: msg("さっきの件、本当に助かりました", {
      reactions: LIKE,
      replies: [reply("いえいえ")],
    }),
    shouldBeCandidate: true,
    rationale:
      "感謝は明確なので候補化されるべき。ただし「さっきの件」が何かはこの投稿から分からず、" +
      "AI要約が意味のある内容を出せない可能性が高い。NiceCatchはメッセージ単位でしか" +
      "判定しないため、複数メッセージを横断した文脈補完は構造的にできない",
    knownLimitation: true,
  },

  // --- 複数人が入り乱れる会話 ---
  {
    id: "R10",
    category: "誤帰属",
    difficulty: "Hard",
    label: "複数人への言及があり、誰への感謝か曖昧",
    message: msg("田中さんと佐藤さんに相談して解決しました。ありがとうございました", {
      reactions: LIKE,
    }),
    shouldBeCandidate: true,
    rationale:
      "投稿者がリアクションを受けているため経路①で候補化される（対象者＝投稿者）。" +
      "田中・佐藤はメンションがないため対象者にならない。これは正しい挙動だが、" +
      "実際に貢献した可能性のある2名を取りこぼしている（FR-310の意識的な割り切り）",
  },

  // --- 単なる作業完了（貢献の証跡が弱い） ---
  {
    id: "R11",
    category: "ノイズ",
    difficulty: "Medium",
    label: "作業完了報告のみ（誰も反応していない）",
    message: msg("チケット#1234を対応完了しました"),
    shouldBeCandidate: false,
    rationale: "リアクションもメンションも感謝もないため、候補化の条件を満たさない",
  },

  // --- 業務固有用語 ---
  {
    id: "R12",
    category: "正常",
    difficulty: "Medium",
    label: "社内略語を含む貢献報告",
    message: msg("基幹のバッチが落ちてたので、DBのロック解除して再実行しました", {
      reactions: LIKE,
      replies: [reply("おかげで朝の処理に間に合いました、ありがとうございます")],
    }),
    shouldBeCandidate: true,
    rationale:
      "略語自体は判定に影響しない（感謝は返信側にあるため）。" +
      "ただしAI要約が社内用語を正しく解釈できるかは別途PoC-05で確認が必要",
  },

  // --- 雑談 ---
  {
    id: "R13",
    category: "ノイズ",
    difficulty: "Trap",
    label: "業務外の雑談への感謝",
    message: msg("お土産ありがとうございます、おいしかったです", {
      reactions: LIKE,
      replies: [reply("よかったです")],
    }),
    shouldBeCandidate: true,
    rationale:
      "感謝・リアクション・返信が揃うため候補化され、信頼度も高くなる。" +
      "業務上の貢献ではないが、機械的には区別できない。" +
      "管理者が「対象外」として却下することを想定（FR-404の却下理由）",
    knownLimitation: true,
  },

  // --- 曖昧な改善 ---
  {
    id: "R14",
    category: "文脈欠落",
    difficulty: "Hard",
    label: "良いことをしたかもしれないが判断が難しい",
    message: msg("念のため設定を見直しておきました", { reactions: LIKE }),
    shouldBeCandidate: true,
    rationale:
      "リアクションがあるため候補化される。実際に価値があったかは 人間の判断に委ねる領域であり、" +
      "システムが判定すべきではない（要件定義書1節：気づきの候補を出し、人が意味づける）",
  },
];

/** 全ケース（基本＋レッドチーム） */
export const allCases: TrapCase[] = [...trapCases, ...redTeamCases];
