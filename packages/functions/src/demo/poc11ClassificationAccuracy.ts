/**
 * PoC-11：貢献タイプ分類・感謝の質判定の妥当性（PoC計画書 3節）。
 *
 * 【この検証の位置づけ】
 * 貢献タイプ（要件定義書9.1.6節）と感謝の質（9.1.3節）の判定は、AIではなく
 * キーワードベースのロジックで行うため、Azure環境なしで検証できる。
 *
 * 特に重視するのは「部下から上司への報告を相談と誤判定していないか」である。
 * 誤判定すると、部下が上司に相談・報告するという通常業務が上司の貢献として
 * カウントされ、役職が上がるほど数値が増える構造になってしまう。
 * PoC計画書の判定基準では、この誤判定が1件でもあれば実装を見直すとしている。
 *
 * 実行：npm run poc:11 --workspace=@nicecatch/functions
 */
import {
  classifyContributionType,
  analyzeGratitudeQuality,
  CONTRIBUTION_TYPE_LABELS,
  type ContributionType,
} from "@nicecatch/shared";

interface TypeCase {
  label: string;
  actorText: string;
  counterpartText: string;
  hasGratitude: boolean;
  counterpartIsSubordinate: boolean;
  expected: ContributionType;
}

const typeCases: TypeCase[] = [
  {
    label: "明示的な感謝",
    actorText: "障害の原因を切り分けて復旧させました",
    counterpartText: "おかげで助かりました、ありがとうございます",
    hasGratitude: true,
    counterpartIsSubordinate: false,
    expected: "gratitude",
  },
  {
    label: "同僚からの技術相談に回答",
    actorText: "手順としては、まず権限設定を確認してみてください",
    counterpartText: "設定で困っています、教えてください",
    hasGratitude: false,
    counterpartIsSubordinate: false,
    expected: "consultation",
  },
  {
    label: "後輩からの質問に回答",
    actorText: "原因としてはキャッシュかと思います",
    counterpartText: "この実装方法わかりますか、アドバイスもらえますか",
    hasGratitude: false,
    counterpartIsSubordinate: false,
    expected: "consultation",
  },
  {
    label: "【最重要】部下から上司への承認依頼（相談と誤判定してはいけない）",
    actorText: "その方針でよいと思います",
    counterpartText: "この方針で進めてよいでしょうか、ご意見をいただけますか",
    hasGratitude: false,
    counterpartIsSubordinate: true,
    expected: "other",
  },
  {
    label: "【最重要】部下からの報告への返答（同上）",
    actorText: "確認しました、その方向で進めてください",
    counterpartText: "どうすればよいか悩んでいます、相談したいです",
    hasGratitude: false,
    counterpartIsSubordinate: true,
    expected: "other",
  },
  {
    label: "質問されたが誰も答えていない",
    actorText: "",
    counterpartText: "この設定方法を教えてください",
    hasGratitude: false,
    counterpartIsSubordinate: false,
    expected: "other",
  },
  {
    label: "レビューでの指摘",
    actorText: "レビューしました。設定が1箇所抜けています",
    counterpartText: "",
    hasGratitude: false,
    counterpartIsSubordinate: false,
    expected: "review",
  },
  {
    label: "知識の共有",
    actorText: "調べた結果を手順書にまとめて共有します",
    counterpartText: "",
    hasGratitude: false,
    counterpartIsSubordinate: false,
    expected: "knowledge",
  },
  {
    label: "業務連絡（貢献ではない）",
    actorText: "本日15時からメンテナンスを実施します",
    counterpartText: "",
    hasGratitude: false,
    counterpartIsSubordinate: false,
    expected: "other",
  },
];

interface QualityCase {
  label: string;
  text: string;
  /** 具体的な裏付けを伴う感謝か */
  expectSubstantive: boolean;
}

const qualityCases: QualityCase[] = [
  { label: "効果への言及", text: "おかげで原因が特定できました", expectSubstantive: true },
  {
    label: "負担への言及",
    text: "お忙しい中ご対応いただきありがとうございました",
    expectSubstantive: true,
  },
  { label: "学びへの言及", text: "教えていただいて理解できました", expectSubstantive: true },
  {
    label: "救済への言及",
    text: "危なかったです、気づかなかったので助かりました",
    expectSubstantive: true,
  },
  { label: "受領の挨拶（裏付けなし）", text: "資料ありがとうございます", expectSubstantive: false },
  {
    label: "定型の締め（裏付けなし）",
    text: "お疲れ様です、ありがとうございました",
    expectSubstantive: false,
  },
  {
    label: "行為への言及のみ（裏付けなし）",
    text: "対応ありがとうございます",
    expectSubstantive: false,
  },
];

function main(): void {
  console.log("=".repeat(72));
  console.log("PoC-11：貢献タイプ分類・感謝の質判定の妥当性");
  console.log("=".repeat(72));

  // --- 貢献タイプの分類 ---
  console.log("\n■ 貢献タイプの分類\n");
  let typeCorrect = 0;
  let subordinateMisclassified = 0;

  for (const tc of typeCases) {
    const actual = classifyContributionType({
      actorText: tc.actorText,
      counterpartText: tc.counterpartText,
      hasGratitude: tc.hasGratitude,
      counterpartIsSubordinate: tc.counterpartIsSubordinate,
    });
    const ok = actual === tc.expected;
    if (ok) typeCorrect += 1;

    // 部下からの相談を「相談対応」と誤判定した件数を別途カウントする
    if (tc.counterpartIsSubordinate && actual === "consultation") {
      subordinateMisclassified += 1;
    }

    console.log(`${ok ? "OK  " : "NG！"} ${tc.label}`);
    console.log(`      判定：${CONTRIBUTION_TYPE_LABELS[actual]}`);
    if (!ok) console.log(`      期待：${CONTRIBUTION_TYPE_LABELS[tc.expected]}`);
  }

  const typeRate = Math.round((typeCorrect / typeCases.length) * 100);

  // --- 「その他」の割合（分類軸が実態に合っているかの指標） ---
  const otherCount = typeCases.filter((tc) => tc.expected === "other").length;
  const otherRate = Math.round((otherCount / typeCases.length) * 100);

  // --- 感謝の質 ---
  console.log("\n■ 感謝の質の判定\n");
  let qualityCorrect = 0;

  for (const qc of qualityCases) {
    const result = analyzeGratitudeQuality(qc.text);
    const ok = result.isSubstantive === qc.expectSubstantive;
    if (ok) qualityCorrect += 1;

    const aspects = result.aspects.length > 0 ? `[${result.aspects.join(", ")}]` : "裏付けなし";
    console.log(`${ok ? "OK  " : "NG！"} ${qc.label}`);
    console.log(`      判定：${aspects}`);
  }

  const qualityRate = Math.round((qualityCorrect / qualityCases.length) * 100);

  // --- 判定 ---
  console.log("\n" + "=".repeat(72));
  console.log(`貢献タイプの一致率：${typeCorrect}/${typeCases.length}（${typeRate}%）`);
  console.log(`感謝の質の一致率：  ${qualityCorrect}/${qualityCases.length}（${qualityRate}%）`);
  console.log(`「その他」の割合：  ${otherRate}%（検証ケース中）`);
  console.log(`部下からの相談を誤判定した件数：${subordinateMisclassified}件`);
  console.log("=".repeat(72));

  let failed = false;

  if (subordinateMisclassified > 0) {
    console.log(
      "\n【要対応】部下から上司への報告・承認依頼を「相談対応」と誤判定している。\n" +
        "  この誤判定を残すと、役職が上がるほど貢献の数値が増える構造になる。\n" +
        "  PoC計画書の判定基準により、判定条件（組織上下関係との突き合わせ）の実装を見直すこと。",
    );
    failed = true;
  }

  if (otherRate > 50) {
    console.log(
      "\n【要検討】「その他」の割合が半数を超えている。\n" +
        "  分類軸が実態に合っていない可能性があるため、タイプの定義そのものを見直すこと。",
    );
  }

  if (typeCorrect < typeCases.length || qualityCorrect < qualityCases.length) {
    console.log("\n【要対応】期待と異なる判定がある。判定ロジックの見直しを検討すること。");
    failed = true;
  }

  if (!failed) {
    console.log("\n判定基準を満たしている。特に、部下からの相談の誤判定は0件。");
    console.log(
      "\nただしこれは合成データでの結果である。相談の判定は「質問の形」と「回答の形」の\n" +
        "両方を見ているため、実際の会話でどう書かれるかによって精度が大きく変わる。\n" +
        "本人画面での内訳表示を有効にする前に、フェーズ4で実データによる確認が必要。",
    );
  }

  if (failed) process.exitCode = 1;
}

main();
