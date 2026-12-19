import { defineConfig } from "vitest/config";

// 負荷の高い環境で、Trigger の登録を検証するテストが、既定の 5000ms を超えることがある。
// 該当する 11 ファイルだけ、testTimeout を 30000ms にする(値は 30000ms のみ検証済み)。
const triggerTestFiles = [
  "test/job00SyncMasterTimerTrigger.test.ts",
  "test/job00SyncMasterTimerTriggerB.test.ts",
  "test/job01DailyTimerTrigger.test.ts",
  "test/job01DailyTimerTriggerB.test.ts",
  "test/job01VerificationHttpTrigger.test.ts",
  "test/job01VerificationHttpTriggerB.test.ts",
  "test/job04DailyNotificationTimerTrigger.test.ts",
  "test/job05ExpireSelfReviewPeriodTimerTrigger.test.ts",
  "test/job06ManagerDigestTimerTrigger.test.ts",
  "test/job07TerminatedUserDeletionTimerTrigger.test.ts",
  "test/job08DataDeletionTimerTrigger.test.ts",
];

export default defineConfig({
  test: {
    projects: [
      { test: { name: "triggers", include: triggerTestFiles, testTimeout: 30000 } },
      {
        test: {
          name: "default",
          include: ["test/**/*.test.ts"],
          exclude: triggerTestFiles,
        },
      },
    ],
  },
});
