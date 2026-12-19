/**
 * 感謝の質の分析（精度向上）。
 * 対応：要件定義書 9.1.3節
 *
 * 【なぜ必要か】「ありがとう」には種類があり、1on1で話す価値が大きく異なる。
 *
 *   儀礼的  「お疲れ様です、ありがとうございました」    → 定型の締め。価値は低い
 *   受領    「資料ありがとうございます」               → 受け取っただけ
 *   行為    「対応ありがとうございます」               → 何かはしてくれた
 *   効果    「おかげで原因が特定できました」           → 成果が出ている。価値が高い
 *   負担    「残業してまで対応いただき助かりました」    → 犠牲を払っている
 *   学び    「教えていただいて理解できました」        → 他者の成長に寄与している
 *   救済    「危なかったです、助かりました」          → 問題を未然に防いだ
 *
 * このうち「効果・負担・学び・救済」への言及がある感謝は、
 * 具体的な貢献の裏付けがあり、1on1の対話材料として明確に価値が高い。
 * 逆に儀礼的・受領の感謝は件数だけ増えてノイズになる。
 *
 * 【使い方】この判定は信頼度を「上げる」方向にのみ使う。
 * 該当しないからといって候補から外すことはしない。表現は多様であり、
 * ここに列挙した語がなくても価値ある感謝は存在するため
 * （取りこぼしより、優先度づけの補助として使う）。
 */

/**
 * 効果・成果への言及。「その行動が何をもたらしたか」が語られている。
 * 要件定義書が重視する「actionDetail（何をしたか）」の裏付けになる。
 */
const EFFECT_PATTERNS: readonly string[] = [
  "おかげ",
  "お陰",
  "解決しました",
  "解決でき",
  "特定でき",
  "判明しました",
  "間に合",
  "進みました",
  "進められ",
  "うまくいき",
  "完了でき",
  "リリースでき",
  "防げ",
  "防止でき",
  "回避でき",
];

/** 相手の負担・労力への言及。犠牲を払った貢献を示す */
const EFFORT_PATTERNS: readonly string[] = [
  "わざわざ",
  "お忙しい中",
  "忙しいところ",
  "残業",
  "休日",
  "夜遅く",
  "早朝",
  "急いで",
  "無理を言って",
  "手を止めて",
];

/** 学び・成長への言及。他者の成長に寄与した貢献を示す */
const LEARNING_PATTERNS: readonly string[] = [
  "勉強になりました",
  "勉強になり",
  "理解でき",
  "分かりました",
  "わかりました",
  "教えていただ",
  "教えてもらい",
  "参考になり",
  "知りませんでした",
  "学びになり",
];

/** 救済・危機回避への言及。問題を未然に防いだ貢献を示す */
const RESCUE_PATTERNS: readonly string[] = [
  "危なかった",
  "助かりました",
  "救われ",
  "気づかなかった",
  "見落として",
  "指摘いただ",
  "教えてもらわなければ",
  "大事にならず",
];

export type GratitudeAspect = "effect" | "effort" | "learning" | "rescue";

export interface GratitudeQuality {
  /** 該当した観点。複数該当しうる */
  aspects: GratitudeAspect[];
  /** 具体的な裏付けを伴う感謝かどうか（1つ以上の観点に該当） */
  isSubstantive: boolean;
}

function containsAny(text: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => text.includes(p));
}

/**
 * 感謝の質を分析する。
 *
 * @param text 分析対象のテキスト。メッセージ本文と返信本文を結合したものを渡す
 *   （感謝は返信に書かれることが多いため）
 */
export function analyzeGratitudeQuality(text: string): GratitudeQuality {
  const aspects: GratitudeAspect[] = [];

  if (containsAny(text, EFFECT_PATTERNS)) aspects.push("effect");
  if (containsAny(text, EFFORT_PATTERNS)) aspects.push("effort");
  if (containsAny(text, LEARNING_PATTERNS)) aspects.push("learning");
  if (containsAny(text, RESCUE_PATTERNS)) aspects.push("rescue");

  return { aspects, isSubstantive: aspects.length > 0 };
}
