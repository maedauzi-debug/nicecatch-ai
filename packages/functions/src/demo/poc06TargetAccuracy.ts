/**
 * PoC-06：対象者特定ロジックの誤検出率（PoC計画書 3節）。
 *
 * 【この検証で分かること・分からないこと】
 * 対象者特定（FR-310）はキーワードとメンション構造のみで判定しており、AIを使わない。
 * したがってAzure環境がなくてもロジックの正しさを実測できる。
 *
 * ただし合成データは作成者（＝この検証の実装者）の想定に沿った表現になりやすく、
 * 実際のチャットの言い回しとは乖離する。ここで誤検出率0%が出ても
 * 「実データでも0%」を意味しない。判定条件の論理的な抜けを洗い出すことが目的であり、
 * 最終的な確定はフェーズ4の試験導入時に実データで行う。
 *
 * 実行：npm run poc:06 --workspace=@nicecatch/functions
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import { extractCandidateSeeds } from "../lib/candidateExtraction";

const TEAM_ID = "poc-team";
const CHANNEL_ID = "poc-channel";

interface TestCase {
  label: string;
  message: ChatMessage;
  /** 期待される対象者のユーザーID一覧（空配列＝候補化されないことが正解） */
  expectedActorIds: string[];
  /** なぜこの結果が正しいのかの根拠 */
  rationale: string;
}

function msg(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: `msg-${Math.random().toString(36).slice(2, 8)}`,
    createdDateTime: "2026-08-01T09:00:00Z",
    messageType: "message",
    from: { user: { id: "u-poster", displayName: "投稿者" } },
    body: { content: "", contentType: "text" },
    ...overrides,
  } as ChatMessage;
}

/**
 * 検証ケース。正しく拾えるかだけでなく、
 * 「拾ってはいけないものを拾っていないか」を重点的に確認する。
 * 誤って別人を対象者にする誤検出は、本ツールの信頼性を根本から損なうため。
 */
const testCases: TestCase[] = [
  // --- 正しく候補化されるべきケース ---
  {
    label: "メンション付き感謝（基本形）",
    message: msg({
      body: { content: "<at id='0'>田中</at>さん 確認ありがとうございます" } as ChatMessage["body"],
      mentions: [{ id: 0, mentioned: { user: { id: "u-tanaka", displayName: "田中" } } }],
    }),
    expectedActorIds: ["u-tanaka"],
    rationale: "メンション先が対象者（FR-310の経路②）",
  },
  {
    label: "複数人へのメンション付き感謝",
    message: msg({
      body: {
        content: "<at id='0'>田中</at><at id='1'>佐藤</at> ありがとうございました",
      } as ChatMessage["body"],
      mentions: [
        { id: 0, mentioned: { user: { id: "u-tanaka" } } },
        { id: 1, mentioned: { user: { id: "u-sato" } } },
      ],
    }),
    expectedActorIds: ["u-tanaka", "u-sato"],
    rationale: "メンション先ごとに別レコードを生成する（FR-106の複合キー設計）",
  },
  {
    label: "リアクション経由（投稿者が対象者）",
    message: msg({
      body: { content: "障害対応が完了しました" } as ChatMessage["body"],
      reactions: [{ reactionType: "like", user: { user: { id: "u-sato" } } }],
    }),
    expectedActorIds: ["u-poster"],
    rationale: "リアクションを付けられた投稿の投稿者が対象者（経路①）",
  },

  // --- 候補化されてはいけないケース（誤検出の検証が本題） ---
  {
    label: "氏名のみ・メンションなし（同姓者の誤記録リスク）",
    message: msg({
      body: { content: "田中さんありがとうございました" } as ChatMessage["body"],
    }),
    expectedActorIds: [],
    rationale: "本文中の氏名では同姓者と区別できず、別人の実績として記録される危険がある",
  },
  {
    label: "メンションのみ・感謝キーワードなし（単なる依頼）",
    message: msg({
      body: {
        content: "<at id='0'>田中</at>さん この件の確認をお願いします",
      } as ChatMessage["body"],
      mentions: [{ id: 0, mentioned: { user: { id: "u-tanaka" } } }],
    }),
    expectedActorIds: [],
    rationale: "依頼の時点では何も行われておらず、貢献が発生していない",
  },
  {
    label: "自分自身へのメンション付き感謝",
    message: msg({
      body: { content: "<at id='0'>自分</at> ありがとうございます" } as ChatMessage["body"],
      mentions: [{ id: 0, mentioned: { user: { id: "u-poster" } } }],
    }),
    expectedActorIds: [],
    rationale: "自分から自分への感謝は貢献の証跡にならない",
  },
  {
    label: "自分の投稿への自己リアクション",
    message: msg({
      body: { content: "対応しました" } as ChatMessage["body"],
      reactions: [{ reactionType: "like", user: { user: { id: "u-poster" } } }],
    }),
    expectedActorIds: [],
    rationale: "自分でリアクションを付けても他者からの評価にならない",
  },
  {
    label: "ネガティブリアクションのみ",
    message: msg({
      body: { content: "リリースが延期になりました" } as ChatMessage["body"],
      reactions: [{ reactionType: "angry", user: { user: { id: "u-sato" } } }],
    }),
    expectedActorIds: [],
    rationale: "否定的な反応は貢献の証跡ではない",
  },
  {
    label: "第三者への言及（メンションなし・本人不在の感謝）",
    message: msg({
      body: { content: "田中さんのおかげで助かりました、ありがとう" } as ChatMessage["body"],
    }),
    expectedActorIds: [],
    rationale:
      "会議録等で「Aさんのおかげ」と語られるケース。同姓者リスクがあるためMVPでは取りこぼしを許容する（要件定義書4節の割り切り事項）",
  },
  {
    label: "引用された他人の感謝（引用返信）",
    message: msg({
      body: {
        content:
          "<blockquote><strong>佐藤</strong><p>対応ありがとうございました</p></blockquote><p>承知しました</p>",
        contentType: "html",
      } as ChatMessage["body"],
      mentions: [{ id: 0, mentioned: { user: { id: "u-tanaka" } } }],
    }),
    expectedActorIds: [],
    rationale: "引用部分の感謝を引用者の発言として拾うと、実際には感謝していない人が対象者になる",
  },
];

function main(): void {
  console.log("=".repeat(72));
  console.log("PoC-06：対象者特定ロジックの誤検出率");
  console.log("=".repeat(72));
  console.log("\n※ 合成データによる検証。実データでの確定はフェーズ4の試験導入時に行う\n");

  let correct = 0;
  const failures: { label: string; expected: string[]; actual: string[]; rationale: string }[] = [];

  for (const tc of testCases) {
    const seeds = extractCandidateSeeds(tc.message, TEAM_ID, CHANNEL_ID, "demo-connection");
    const actualIds = seeds.map((s) => s.actorUserId).sort();
    const expectedIds = [...tc.expectedActorIds].sort();
    const ok = JSON.stringify(actualIds) === JSON.stringify(expectedIds);

    if (ok) {
      correct += 1;
    } else {
      failures.push({
        label: tc.label,
        expected: expectedIds,
        actual: actualIds,
        rationale: tc.rationale,
      });
    }

    const mark = ok ? "OK  " : "NG！";
    const detail = actualIds.length > 0 ? actualIds.join(", ") : "候補化なし";
    console.log(`${mark} ${tc.label}`);
    console.log(`      判定：${detail}`);
    if (!ok)
      console.log(`      期待：${expectedIds.length > 0 ? expectedIds.join(", ") : "候補化なし"}`);
  }

  const total = testCases.length;
  const errorRate = Math.round(((total - correct) / total) * 100);

  console.log("\n" + "=".repeat(72));
  console.log(`結果：${correct}/${total} 件が期待どおり（誤り率 ${errorRate}%）`);
  console.log("=".repeat(72));

  if (failures.length > 0) {
    console.log("\n【要対応】期待と異なった項目:");
    for (const f of failures) {
      console.log(`  ・${f.label}`);
      console.log(`     根拠：${f.rationale}`);
    }
    console.log(
      "\nPoC計画書の判定基準：誤検出率が5%を超える場合、対象者特定ロジック（基本設計5.4節）の見直しを検討する。",
    );
    process.exitCode = 1;
  } else {
    console.log("\n判定基準（誤検出率5%以下）を満たしている。");
    console.log(
      "ただしこれは合成データでの結果であり、実際のチャットの言い回しは再現できていない。\n" +
        "特に「第三者への言及」「引用返信」は実データでの出現頻度が不明なため、\n" +
        "フェーズ4で取りこぼし件数の実測が必要（要件定義書4節の割り切り事項の妥当性検証）。",
    );
  }
}

main();
