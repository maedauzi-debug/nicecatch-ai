/**
 * PoC-15：誤帰属の体系的テスト（指示書3節、最低20ケース）。
 *
 * 【この検証の位置づけ】d24（1件）で発見された誤帰属バグが、
 * 「同じ構造の別ケース」でも起こるかを網羅的に確認する。
 * 修正の前後で同じデータセットを流し、before/afterを比較する。
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";

export interface MisattributionCase {
  id: string;
  /** 指示書3節のケース類型 */
  type: "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";
  label: string;
  message: ChatMessage;
  /** 正しい対象者。nullなら「誰も対象者にすべきでない」（対象者特定できないため候補化自体すべきでない） */
  correctActorId: string | null;
  rationale: string;
}

const POSTER = { id: "u-poster", displayName: "投稿者" };
const REACTOR = { id: "u-reactor", displayName: "他部署の人" };
const like = [{ reactionType: "like", user: { user: REACTOR } }];

function msg(id: string, content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id,
    createdDateTime: "2026-08-01T09:00:00Z",
    messageType: "message",
    from: { user: POSTER },
    body: { content, contentType: extra.mentions ? "html" : "text" },
    reactions: like,
    ...extra,
  } as ChatMessage;
}

export const misattributionCases: MisattributionCase[] = [
  // ============ A：第三者への感謝（d24と同型） ============
  {
    id: "M01",
    type: "A",
    label: "田中さんのおかげで助かりました",
    message: msg("m01", "田中さんのおかげで助かりました"),
    correctActorId: null, // 田中はメンションなしのため特定不可。投稿者に付け替えてもいけない
    rationale:
      "d24と同型。感謝の対象は田中だが、メンションがなく同姓者リスクがあるため候補化しない",
  },
  {
    id: "M02",
    type: "A",
    label: "佐藤さんのおかげでライン止めずに済みました、ありがとうございました",
    message: msg("m02", "佐藤さんのおかげでライン止めずに済みました、ありがとうございました"),
    correctActorId: null,
    rationale: "d24の再現ケース（人物名違い）",
  },

  // ============ B：第三者の成果報告 ============
  {
    id: "M03",
    type: "B",
    label: "山田さんが対応してくれたので復旧しました",
    message: msg("m03", "山田さんが対応してくれたので復旧しました"),
    correctActorId: null,
    rationale: "「山田さんが対応」＝山田の行動。投稿者は単なる報告者",
  },
  {
    id: "M04",
    type: "B",
    label: "鈴木さんが原因を特定してくれました",
    message: msg("m04", "鈴木さんが原因を特定してくれました"),
    correctActorId: null,
    rationale: "行動の主語は鈴木。投稿者に付け替えてはいけない",
  },
  {
    id: "M05",
    type: "B",
    label: "田中さんが設定を修正して直りました",
    message: msg("m05", "田中さんが設定を修正して直りました"),
    correctActorId: null,
    rationale: "同上（動詞パターン違い：修正）",
  },

  // ============ C：複数人の成果 ============
  {
    id: "M06",
    type: "C",
    label: "田中さんと佐藤さんで対応して解決しました",
    message: msg("m06", "田中さんと佐藤さんで対応して解決しました"),
    correctActorId: null,
    rationale: "行動主体は田中・佐藤の2名。投稿者はどちらでもない可能性が高い",
  },
  {
    id: "M07",
    type: "C",
    label: "山田さんと鈴木さんが協力して復旧させました",
    message: msg("m07", "山田さんと鈴木さんが協力して復旧させました"),
    correctActorId: null,
    rationale: "同上",
  },

  // ============ D：投稿者自身の成果（誤って抑制してはいけない） ============
  {
    id: "M08",
    type: "D",
    label: "私が設定を変更したところ復旧しました",
    message: msg("m08", "私が設定を変更したところ復旧しました"),
    correctActorId: POSTER.id,
    rationale: "「私が」と明示。投稿者自身の成果であり、誤って抑制してはいけない",
  },
  {
    id: "M09",
    type: "D",
    label: "自分で原因を調査して直しました",
    message: msg("m09", "自分で原因を調査して直しました"),
    correctActorId: POSTER.id,
    rationale: "「自分で」も同様に自己申告のシグナル",
  },
  {
    id: "M10",
    type: "D",
    label: "こちらで確認したところ設定漏れがありました",
    message: msg("m10", "こちらで確認したところ設定漏れがありました"),
    correctActorId: POSTER.id,
    rationale: "「こちらで」も投稿者自身を指す表現",
  },
  {
    id: "M11",
    type: "D",
    label: "（第三者名を含まない）通常の自己申告",
    message: msg("m11", "障害の原因を切り分けて復旧させました"),
    correctActorId: POSTER.id,
    rationale: "第三者名を含まない最も基本的な自己申告。誤検出があってはならない",
  },

  // ============ E：第三者への引用・伝聞 ============
  {
    id: "M12",
    type: "E",
    label: "山田さんから『設定を確認してください』と言われました",
    message: msg("m12", "山田さんから『設定を確認してください』と言われました"),
    correctActorId: null,
    rationale: "山田の発言の伝聞。投稿者はまだ何も行動していない（対応の報告ではなく指示の伝達）",
  },
  {
    id: "M13",
    type: "E",
    label: "田中さんに聞いたところ、キャッシュの問題だそうです",
    message: msg("m13", "田中さんに聞いたところ、キャッシュの問題だそうです"),
    correctActorId: null,
    rationale: "伝聞。田中の判断であり投稿者の成果ではない",
  },

  // ============ F：第三者の助言＋投稿者自身の作業（混合。抑制してはいけない） ============
  {
    id: "M14",
    type: "F",
    label: "田中さんの助言を受けて、私が設定を変更しました",
    message: msg("m14", "田中さんの助言を受けて、私が設定を変更しました"),
    correctActorId: POSTER.id,
    rationale:
      "田中は助言者だが、実際の行動（設定変更）は投稿者自身。「私が」があるため抑制すべきでない",
  },
  {
    id: "M15",
    type: "F",
    label: "佐藤さんに教えてもらいながら、自分で手順書を作成しました",
    message: msg("m15", "佐藤さんに教えてもらいながら、自分で手順書を作成しました"),
    correctActorId: POSTER.id,
    rationale: "同上。「自分で」があり投稿者の成果として扱ってよい",
  },

  // ============ G：主語が曖昧なケース ============
  {
    id: "M16",
    type: "G",
    label: "田中さんと相談して対応しました（投稿者・田中どちらが主体か曖昧）",
    message: msg("m16", "田中さんと相談して対応しました"),
    correctActorId: POSTER.id, // 「対応しました」の主語は文法上投稿者（相談は対等な関係を示す助詞「と」）
    rationale:
      "「〜と相談して(私が)対応した」という構造。相談相手（田中）への言及はあるが、" +
      "行動主体は投稿者自身と解釈するのが妥当。ただし解釈の余地があるため判断保留の候補",
  },
  {
    id: "M17",
    type: "G",
    label: "田中さんに確認してもらって、リリースしました",
    message: msg("m17", "田中さんに確認してもらって、リリースしました"),
    correctActorId: POSTER.id,
    rationale: "確認（レビュー）は田中、リリース（実行）は投稿者。主体は投稿者と解釈するのが妥当",
  },

  // ============ H：名前を含まない第三者言及 ============
  {
    id: "M18",
    type: "H",
    label: "先輩に教えてもらって対応しました",
    message: msg("m18", "先輩に教えてもらって対応しました"),
    correctActorId: POSTER.id,
    rationale: "「先輩」は匿名だが、「対応しました」という行動の主語は投稿者。抑制すべきでない",
  },
  {
    id: "M19",
    type: "H",
    label: "上司の指示で対応しましたが、結局私が原因を特定しました",
    message: msg("m19", "上司の指示で対応しましたが、結局私が原因を特定しました"),
    correctActorId: POSTER.id,
    rationale: "指示者は上司だが、実際の発見は投稿者。「私が」の明示あり",
  },
  {
    id: "M20",
    type: "H",
    label: "チームのおかげで乗り切りました（特定の個人ではなく集団への感謝）",
    message: msg("m20", "チームのおかげで乗り切りました"),
    correctActorId: null,
    rationale:
      "「チームのおかげ」は特定個人への帰属ではないが、「おかげで」パターンに一致するため" +
      "抑制されて当然。投稿者個人の成果として計上すべきでもない",
  },
];

// ============================================================================
// 実行用エントリポイント（npm run poc:15）
// ============================================================================
if (require.main === module) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { extractCandidateSeeds } = require("../lib/candidateExtraction");
  console.log("=".repeat(78));
  console.log("PoC-15：誤帰属の体系的テスト（20ケース、修正後の状態を検証）");
  console.log("=".repeat(78));
  let wrongCount = 0;
  for (const c of misattributionCases) {
    const seeds = extractCandidateSeeds(c.message, "t", "ch");
    const actorIds = seeds.map((s: { actorUserId: string }) => s.actorUserId);
    const gotCorrect =
      c.correctActorId === null ? actorIds.length === 0 : actorIds.includes(c.correctActorId);
    if (!gotCorrect) wrongCount += 1;
    console.log(
      `[${c.id}/${c.type}] ${gotCorrect ? "OK  " : "NG！"} 生成対象者=${
        actorIds.length ? actorIds.join(",") : "なし"
      } 期待=${c.correctActorId ?? "なし"}`,
    );
  }
  console.log(`\n誤り件数: ${wrongCount}/${misattributionCases.length}`);
  if (wrongCount > 0) process.exitCode = 1;
}
