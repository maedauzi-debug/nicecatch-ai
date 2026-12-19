/**
 * PoC-16：無言リアクション A/Bテストデータ（指示書6節、最低50ケース）。
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";

export interface ABCase {
  id: string;
  group: "拾うべき" | "拾ってはいけない" | "曖昧";
  label: string;
  message: ChatMessage;
  /** このケースがB案で新たに拾われることが「正しい」とされるか */
  shouldBeCaughtByB: boolean;
}

let counter = 0;
function msg(content: string, hasReaction = true): ChatMessage {
  counter += 1;
  return {
    id: `ab-${counter}`,
    createdDateTime: "2026-08-01T09:00:00Z",
    messageType: "message",
    from: { user: { id: "u-poster", displayName: "投稿者" } },
    body: { content, contentType: "text" },
    reactions: hasReaction ? [{ reactionType: "like", user: { user: { id: "u-reactor" } } }] : [],
  } as ChatMessage;
}

export const abCases: ABCase[] = [
  // ============ 本当に拾うべきケース（無言👍＋完了表現） ============
  {
    id: "AB01",
    group: "拾うべき",
    label: "紙詰まり解消",
    message: msg("プリンターの紙詰まりの原因を特定して修正しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB02",
    group: "拾うべき",
    label: "問題解決",
    message: msg("DBのロック待ちが原因でした。ロック取得順序を見直して解決しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB03",
    group: "拾うべき",
    label: "障害対応",
    message: msg("本番障害の原因を切り分けて復旧させました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB04",
    group: "拾うべき",
    label: "FAQ作成",
    message: msg("新人向けのFAQページを作成しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB05",
    group: "拾うべき",
    label: "セキュリティ対応",
    message: msg("脆弱性のあった認証トークンを更新し、対応完了しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB06",
    group: "拾うべき",
    label: "手作業削減",
    message: msg("月次集計を自動化するマクロを作成しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB07",
    group: "拾うべき",
    label: "設定変更で解決",
    message: msg("キャッシュの設定を変更して問題を解決しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB08",
    group: "拾うべき",
    label: "手順書整備",
    message: msg("障害対応の手順書を整理しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB09",
    group: "拾うべき",
    label: "リリース対応",
    message: msg("修正パッチを本番にリリースしました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB10",
    group: "拾うべき",
    label: "バグ修正",
    message: msg("メモリリークのバグを修正しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB11",
    group: "拾うべき",
    label: "監視改善",
    message: msg("アラート条件を見直して誤検知を減らす対応を実施しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB12",
    group: "拾うべき",
    label: "移行作業完了",
    message: msg("旧システムからのデータ移行が完了しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB13",
    group: "拾うべき",
    label: "テスト整備",
    message: msg("回帰テストを追加して再発を防止しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB14",
    group: "拾うべき",
    label: "権限整理",
    message: msg("不要になったアクセス権限を整理しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB15",
    group: "拾うべき",
    label: "デプロイ改善",
    message: msg("デプロイ手順を自動化するスクリプトを作成しました"),
    shouldBeCaughtByB: true,
  },

  // ============ 拾ってはいけないケース ============
  {
    id: "AB16",
    group: "拾ってはいけない",
    label: "了解👍",
    message: msg("了解しました"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB17",
    group: "拾ってはいけない",
    label: "ありがとう👍（A案の担当範囲）",
    message: msg("ありがとうございます"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB18",
    group: "拾ってはいけない",
    label: "単なる予定確認",
    message: msg("明日14時から定例会議です"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB19",
    group: "拾ってはいけない",
    label: "雑談",
    message: msg("今日は暑いですね"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB20",
    group: "拾ってはいけない",
    label: "業務連絡（作業開始）",
    message: msg("これからメンテナンス作業に入ります"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB21",
    group: "拾ってはいけない",
    label: "既知情報の確認",
    message: msg("先週決めた通り日曜3時にバックアップを実行します"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB22",
    group: "拾ってはいけない",
    label: "単なる作業完了（内容薄い）",
    message: msg("チケット#123対応完了しました"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB23",
    group: "拾ってはいけない",
    label: "承知の返事",
    message: msg("承知いたしました"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB24",
    group: "拾ってはいけない",
    label: "定型の締め",
    message: msg("以上、共有でした"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB25",
    group: "拾ってはいけない",
    label: "単純な質問",
    message: msg("これっていつまでに対応必要ですか"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB26",
    group: "拾ってはいけない",
    label: "リアクションなしの完了報告",
    message: msg("資料を更新しました", false),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB27",
    group: "拾ってはいけない",
    label: "自分の予定共有",
    message: msg("来週から出張のため対応が遅れます"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB28",
    group: "拾ってはいけない",
    label: "他者への依頼",
    message: msg("この件、来週までに対応お願いします"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB29",
    group: "拾ってはいけない",
    label: "単なる相槌",
    message: msg("なるほど、そうします"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB30",
    group: "拾ってはいけない",
    label: "休暇連絡",
    message: msg("明日休暇をいただきます"),
    shouldBeCaughtByB: false,
  },

  // ============ 曖昧なケース ============
  {
    id: "AB31",
    group: "曖昧",
    label: "内容は良さそうだが成果不明",
    message: msg("色々調べてみました"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB32",
    group: "曖昧",
    label: "本文が短い",
    message: msg("直しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB33",
    group: "曖昧",
    label: "文脈不足",
    message: msg("あの件、対応しておきました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB34",
    group: "曖昧",
    label: "完了はしたが軽微",
    message: msg("誤字を1箇所修正しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB35",
    group: "曖昧",
    label: "実施したが効果不明",
    message: msg("念のため設定を見直して実施しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB36",
    group: "曖昧",
    label: "対応の意思表示のみ",
    message: msg("この件は対応します"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB37",
    group: "曖昧",
    label: "完了だが自明の作業",
    message: msg("いつも通り定例レポートを作成しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB38",
    group: "曖昧",
    label: "部分的完了",
    message: msg("半分ほど対応完了しました、残りは明日"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB39",
    group: "曖昧",
    label: "確認のみで完了は伴わない",
    message: msg("状況を確認しました"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB40",
    group: "曖昧",
    label: "完了+疑問形",
    message: msg("修正しましたが、これで合ってますか"),
    shouldBeCaughtByB: true,
  },

  // ============ 追加10ケース（合計50件） ============
  {
    id: "AB41",
    group: "拾うべき",
    label: "エラー解消",
    message: msg("エラーの原因を調査して解決しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB42",
    group: "拾うべき",
    label: "自動化",
    message: msg("手動でやっていたチェックを自動化するツールを作成しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB43",
    group: "拾うべき",
    label: "パフォーマンス改善",
    message: msg("クエリを見直して処理速度を改善しました"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB44",
    group: "拾ってはいけない",
    label: "OK👍",
    message: msg("OKです"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB45",
    group: "拾ってはいけない",
    label: "確認しますの返事",
    message: msg("確認しますね"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB46",
    group: "拾ってはいけない",
    label: "情報共有の予告のみ",
    message: msg("後で資料を共有します"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB47",
    group: "拾ってはいけない",
    label: "単なる同意",
    message: msg("それでいいと思います"),
    shouldBeCaughtByB: false,
  },
  {
    id: "AB48",
    group: "曖昧",
    label: "完了+ネガティブ含意",
    message: msg("応急処置で復旧しましたが、根本原因は不明です"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB49",
    group: "曖昧",
    label: "完了報告+免責的表現",
    message: msg("一応対応完了としましたが自信はありません"),
    shouldBeCaughtByB: true,
  },
  {
    id: "AB50",
    group: "拾うべき",
    label: "ドキュメント更新",
    message: msg("古くなっていた運用ドキュメントを更新しました"),
    shouldBeCaughtByB: true,
  },
];
