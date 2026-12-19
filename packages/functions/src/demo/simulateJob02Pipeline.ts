/**
 * ローカル・パイプラインシミュレーション（JOB-02→JOB-03フルパイプライン版）。
 *
 * simulatePipeline.ts が抽出ロジックのみを見せるのに対し、こちらは
 * マスキング→抽出（JOB-02）→AI分析・登録（JOB-03、現状はスタブ）→状態確認まで、
 * 正しいジョブ境界（基本設計書4.1節）に沿って通して実行する。
 *
 * 実行：npx ts-node src/demo/simulateJob02Pipeline.ts
 */
import type { ChatMessage } from "@microsoft/microsoft-graph-types";
import { extractSeeds } from "../jobs/job02ProcessMessages";
import { registerCandidates } from "../jobs/job03RegisterCandidates";
import { runJob05ExpireSelfReviewPeriod } from "../jobs/job05ExpireSelfReviewPeriod";
import { groupCandidatesForDailyNotification } from "../jobs/job04DailyNotification";
import { InMemoryCandidateRepository } from "../repositories/candidateRepository";
import { InMemoryOrgRelationRepository } from "../repositories/orgRelationRepository";
import { filterAndRedactForSelf } from "../lib/visibilityFilter";
import { getCandidatesForManager } from "../lib/candidateViewService";
import { createGuestUserChecker } from "../lib/guestFilter";

const TEAM_ID = "demo-team";
const CHANNEL_ID = "demo-channel";
const GUEST_USER_ID = "u-guest-vendor"; // 業務委託等のゲストアカウントという想定
const guestChecker = createGuestUserChecker([GUEST_USER_ID]);

const messages: ChatMessage[] = [
  {
    id: "msg-01",
    createdDateTime: "2026-08-01T09:00:00Z",
    from: { user: { id: "u-yamada", displayName: "山田 太郎" } },
    body: { content: "障害調査、原因が切り分けできました", contentType: "text" },
    reactions: [
      { reactionType: "like", user: { user: { id: "u-sato", displayName: "佐藤 花子" } } },
      { reactionType: "heart", user: { user: { id: "u-tanaka", displayName: "田中 一郎" } } },
    ],
  } as ChatMessage,
  {
    id: "msg-02",
    createdDateTime: "2026-08-01T10:00:00Z",
    from: { user: { id: "u-ito", displayName: "伊藤 三郎" } },
    body: {
      content:
        "<at id='0'>山田</at>さん 確認ありがとうございます、助かりました。連絡はito@example.comまで",
      contentType: "html",
    },
    mentions: [{ id: 0, mentioned: { user: { id: "u-yamada", displayName: "山田 太郎" } } }],
  } as ChatMessage,
  {
    id: "msg-03",
    createdDateTime: "2026-07-25T09:00:00Z", // 8日前 → 確認期間(3日)を過ぎている想定
    from: { user: { id: "u-yamada", displayName: "山田 太郎" } },
    body: { content: "レビューありがとうございます", contentType: "text" },
    reactions: [
      { reactionType: "like", user: { user: { id: "u-suzuki", displayName: "鈴木 次郎" } } },
    ],
  } as ChatMessage,
  {
    id: "msg-04",
    createdDateTime: "2026-08-01T11:00:00Z",
    from: { user: { id: "u-endo", displayName: "遠藤 九郎" } },
    body: { content: "資料の確認、助かりました", contentType: "text" },
    reactions: [
      // このリアクションを付けた人がゲスト（業務委託）という想定。FR-107で候補化されないはず
      { reactionType: "like", user: { user: { id: GUEST_USER_ID, displayName: "外部 委託太郎" } } },
    ],
  } as ChatMessage,
];

async function main(): Promise<void> {
  const repository = new InMemoryCandidateRepository();

  console.log("=".repeat(70));
  console.log("JOB-02→JOB-03 フルパイプライン シミュレーション");
  console.log("（マスキング→抽出→AI分析[スタブ]→登録→確認期間経過→可視性フィルタ→通知）");
  console.log("=".repeat(70));

  // --- JOB-02：本日分のメッセージから種を抽出（DB登録はまだしない） ---
  const job02Result = extractSeeds({
    connectionId: "demo-connection",
    messages: [messages[0]!, messages[1]!, messages[3]!], // msg-04にゲスト関与のケースを含む
    teamId: TEAM_ID,
    channelId: CHANNEL_ID,
    guestChecker,
  });
  console.log("\n--- JOB-02実行結果（種の抽出のみ。まだDBには登録されていない） ---");
  console.log({
    messagesProcessed: job02Result.messagesProcessed,
    seedCount: job02Result.seeds.length,
    guestExcludedCount: job02Result.guestExcludedCount,
  });
  console.log(
    `FR-107チェック：msg-04（ゲストがリアクション）は候補化されないはず → ${
      job02Result.guestExcludedCount > 0 ? "OK（除外された）" : "NG（除外されていない）"
    }`,
  );

  // --- JOB-03：AI分析（現状はスタブ）→ T_CANDIDATEへ登録 ---
  const job03Result = await registerCandidates({
    connectionId: "demo-connection",
    seeds: job02Result.seeds,
    repository,
    detectedAtIso: "2026-08-02T02:00:00Z",
    selfReviewPeriodDays: 3,
  });
  console.log("\n--- JOB-03実行結果（ここで初めてDBに登録される） ---");
  console.log(job03Result);

  // --- 8日前のメッセージも処理（確認期間経過のデモ用に別途detectedAtで登録） ---
  const oldSeeds = extractSeeds({
    connectionId: "demo-connection",
    messages: [messages[2]!],
    teamId: TEAM_ID,
    channelId: CHANNEL_ID,
    guestChecker,
  });
  await registerCandidates({
    connectionId: "demo-connection",
    seeds: oldSeeds.seeds,
    repository,
    detectedAtIso: "2026-07-26T02:00:00Z", // この時点で生成されたことにする
    selfReviewPeriodDays: 3,
  });

  const allBeforeJob05 = await repository.findAll();
  console.log("\n--- JOB-05実行前の全候補（actionDetailはスタブ値。実際のAI分析ではない） ---");
  for (const c of allBeforeJob05) {
    console.log(
      `  #${c.candidateId} 対象者=${c.actorDisplayName} status=${c.status} 期限=${c.selfReviewDeadline}`,
    );
    console.log(`      actionDetail: ${c.actionDetail}`);
  }

  // --- JOB-05：確認期間経過処理（「現在時刻」を2026-08-02として実行） ---
  const job05Result = await runJob05ExpireSelfReviewPeriod(repository, "2026-08-02T03:00:00Z");
  console.log("\n--- JOB-05実行結果 ---");
  console.log(`遷移した候補ID: ${job05Result.transitionedCandidateIds.join(", ") || "なし"}`);

  const allAfterJob05 = await repository.findAll();
  console.log("\n--- JOB-05実行後の全候補 ---");
  for (const c of allAfterJob05) {
    console.log(`  #${c.candidateId} 対象者=${c.actorDisplayName} status=${c.status}`);
  }

  // --- 可視性フィルタ：本人（山田）視点 ---
  console.log("\n--- 本人（山田太郎）から見える候補 ---");
  const selfView = filterAndRedactForSelf(allAfterJob05, "u-yamada");
  for (const c of selfView) {
    console.log(`  #${c.candidateId} status=${c.status}`);
  }

  // --- 可視性フィルタ：管理者視点（組織関係マスタ経由。FR-108→FR-402） ---
  const orgRepo = new InMemoryOrgRelationRepository([
    { managerUserId: "mgr-1", memberUserId: "u-yamada", source: "entra", validFrom: "2026-01-01" },
  ]);
  console.log("\n--- 管理者（mgr-1。組織関係マスタで山田の上司と定義）から見える候補 ---");
  const managerView = await getCandidatesForManager({
    managerUserId: "mgr-1",
    asOfDate: "2026-08-02",
    candidates: allAfterJob05,
    orgRelationRepository: orgRepo,
  });
  for (const c of managerView) {
    console.log(`  #${c.candidateId} status=${c.status}`);
  }
  console.log(
    `（全${allAfterJob05.length}件中、管理者に見えるのは${managerView.length}件。差分はpending_self_review中のもの）`,
  );

  // --- 別の管理者（配下にいない）からは何も見えないことの確認 ---
  const otherManagerView = await getCandidatesForManager({
    managerUserId: "mgr-other",
    asOfDate: "2026-08-02",
    candidates: allAfterJob05,
    orgRelationRepository: orgRepo,
  });
  console.log(
    `FR-402チェック：配下にいない管理者（mgr-other）から見える候補数 = ${otherManagerView.length} → ${
      otherManagerView.length === 0 ? "OK（何も見えない）" : "NG（見えてしまっている）"
    }`,
  );

  // --- 基本設計書10.4節：Repository層でのhidden_by_self除外（クエリレベル保証）の実証 ---
  // 既存のgetCandidatesForManager（上のmanagerView）は「取得済みの全件配列」を受け取って
  // 事後フィルタする構造のままであり、ここでは変更しない。代わりに、新設した
  // repository.findVisibleToManagerが同じ結果を返すことを確認し、将来の本番実装
  // （API・Route Handler）がこちらを使えば、10.4節の「クエリレベルでの除外」を
  // 満たせることを実証する。
  const managedUserIdsForRepoCheck = await orgRepo.findMemberUserIds("mgr-1", "2026-08-02");
  const managerViewViaRepository = await repository.findVisibleToManager(
    managedUserIdsForRepoCheck,
  );
  const matchesExistingBehavior =
    managerViewViaRepository.length === managerView.length &&
    managerViewViaRepository.every((c, i) => c.candidateId === managerView[i]?.candidateId);
  console.log(
    `\n10.4節チェック：repository.findVisibleToManagerの結果が既存のmanagerViewと一致 = ${
      matchesExistingBehavior ? "OK（一致）" : "NG（不一致）"
    }（${managerViewViaRepository.length}件）`,
  );

  // --- NT-01：本日分の通知バッチング ---
  const notifiable = allBeforeJob05
    .filter((c) => c.detectedAt === "2026-08-02T02:00:00Z")
    .flatMap((c) =>
      c.connectionId
        ? [{ candidateId: c.candidateId, actorUserId: c.actorUserId, connectionId: c.connectionId }]
        : [],
    );
  const batches = groupCandidatesForDailyNotification(notifiable);
  console.log("\n--- 本日分の通知バッチ（NT-01） ---");
  for (const b of batches) {
    console.log(`  ${b.recipientUserId} 宛：候補${b.candidateIds.length}件をまとめて1通で通知`);
  }

  console.log(
    "\n注：actionDetail・summary・categoriesは全て「[AI未接続・仮データ]」から始まる。" +
      "これはjob03RegisterCandidates.tsのstubEnrichSeed()が生成した仮の値であり、" +
      "実際のAzure OpenAI連携が実装されるまでは意味のある内容にはならない。",
  );
}

main();
