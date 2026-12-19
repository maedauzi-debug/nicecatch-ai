import { describe, it, expect } from "vitest";
import { determineFetchPeriod } from "../src/jobs/job01FetchMessages";

describe("determineFetchPeriod（JOB-01の取得期間決定。人間判断により確定した仕様）", () => {
  it("初回（記録なし）：JOB-01実行時刻を基準とした直近30×24時間になる", () => {
    const executedAtIso = "2026-08-20T01:00:00.000Z";
    const period = determineFetchPeriod(undefined, executedAtIso);

    expect(period.end).toBe(executedAtIso);
    // 30日 = 30*24*60*60*1000ms 前
    expect(period.start).toBe("2026-07-21T01:00:00.000Z");
  });

  it("2回目以降：前回成功取得日時から今回の実行時刻までになる", () => {
    const lastSuccessFetchedAt = "2026-08-19T01:00:00.000Z";
    const executedAtIso = "2026-08-20T01:00:00.000Z";
    const period = determineFetchPeriod(lastSuccessFetchedAt, executedAtIso);

    expect(period.start).toBe(lastSuccessFetchedAt);
    expect(period.end).toBe(executedAtIso);
  });

  it("重要：境界は半開区間[start, end)。endは常にexecutedAtIsoと同じ値になる（含まない境界の起点）", () => {
    const executedAtIso = "2026-08-20T01:00:00.000Z";
    const period = determineFetchPeriod("2026-08-19T01:00:00.000Z", executedAtIso);
    expect(period.end).toBe(executedAtIso);
  });
});
