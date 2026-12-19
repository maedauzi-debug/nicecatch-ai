import { describe, it, expect } from "vitest";
import {
  addCalendarDays,
  calculateSelfReviewDeadline,
  getJstCalendarDayUtcRange,
} from "../src/lib/dateUtil";

/** UTCのISO文字列をJSTの「YYYY/M/D H:mm」形式にして検証しやすくする */
function toJst(iso: string): string {
  return new Date(iso).toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

describe("addCalendarDays", () => {
  it("指定日数を加算する", () => {
    expect(addCalendarDays("2026-08-01T00:00:00Z", 3)).toBe("2026-08-04T00:00:00.000Z");
  });

  it("月をまたぐ加算ができる", () => {
    expect(addCalendarDays("2026-08-30T00:00:00Z", 3)).toBe("2026-09-02T00:00:00.000Z");
  });

  it("うるう年の2月をまたげる", () => {
    expect(addCalendarDays("2028-02-27T00:00:00Z", 3)).toBe("2028-03-01T00:00:00.000Z");
  });
});

describe("calculateSelfReviewDeadline（FR-606）", () => {
  it("重要：深夜バッチで生成されても、期限は3日後の18:00 JSTになる", () => {
    // バッチは既定01:00 JST（前日16:00 UTC）に動く。
    // 単純にN日後の同時刻を期限にすると深夜1時が期限となり、
    // 本人は「3日目の日中に見たら既に公開済み」という体験になってしまう。
    const deadline = calculateSelfReviewDeadline("2026-08-01T16:00:00Z", 3);
    expect(toJst(deadline)).toBe("2026/8/5 18:00");
  });

  it("昼間に生成されても、期限は同じく3日後の18:00 JST", () => {
    const deadline = calculateSelfReviewDeadline("2026-08-02T03:00:00Z", 3);
    expect(toJst(deadline)).toBe("2026/8/5 18:00");
  });

  it("JSTの深夜23時台に生成されても、日付の解釈がずれない", () => {
    // UTC上では8/2 14:00だが、JSTでは8/2 23:00。JST基準で3日後は8/5でなければならない
    const deadline = calculateSelfReviewDeadline("2026-08-02T14:00:00Z", 3);
    expect(toJst(deadline)).toBe("2026/8/5 18:00");
  });

  it("生成時刻がUTC 15:00以降（JSTで翌日）でも、JSTの日付基準で計算される", () => {
    // UTC 8/1 15:30 = JST 8/2 00:30。JST基準の3日後は8/5
    const deadline = calculateSelfReviewDeadline("2026-08-01T15:30:00Z", 3);
    expect(toJst(deadline)).toBe("2026/8/5 18:00");
  });

  it("期限時刻はカスタマイズできる（組織の終業時刻に合わせられる）", () => {
    const deadline = calculateSelfReviewDeadline("2026-08-02T03:00:00Z", 3, 17);
    expect(toJst(deadline)).toBe("2026/8/5 17:00");
  });

  it("日数を変えられる（M_SYSTEM_PARAM.self_review_period_daysに対応）", () => {
    const deadline = calculateSelfReviewDeadline("2026-08-02T03:00:00Z", 5);
    expect(toJst(deadline)).toBe("2026/8/7 18:00");
  });

  it("月をまたぐ場合も正しく計算される", () => {
    const deadline = calculateSelfReviewDeadline("2026-08-30T03:00:00Z", 3);
    expect(toJst(deadline)).toBe("2026/9/2 18:00");
  });

  it("年をまたぐ場合も正しく計算される", () => {
    const deadline = calculateSelfReviewDeadline("2026-12-30T03:00:00Z", 3);
    expect(toJst(deadline)).toBe("2027/1/2 18:00");
  });

  it("戻り値はUTCのISO 8601形式（DBにはUTCで保存する）", () => {
    const deadline = calculateSelfReviewDeadline("2026-08-02T03:00:00Z", 3);
    expect(deadline).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});

describe("getJstCalendarDayUtcRange（JOB-00→JOB-01依存制御）", () => {
  it("JST深夜0時台の時刻から、正しくその日のUTC範囲を返す", () => {
    // 2026-09-15T15:30:00Z はJST 2026-09-16 00:30
    const { utcStart, utcEnd } = getJstCalendarDayUtcRange("2026-09-15T15:30:00Z");
    expect(utcStart).toBe("2026-09-15T15:00:00.000Z"); // JST 2026-09-16 00:00
    expect(utcEnd).toBe("2026-09-16T15:00:00.000Z"); // JST 2026-09-17 00:00
  });

  it("JST日中の時刻からも、当日のUTC範囲を正しく返す", () => {
    // 2026-09-15T05:00:00Z はJST 2026-09-15 14:00
    const { utcStart, utcEnd } = getJstCalendarDayUtcRange("2026-09-15T05:00:00Z");
    expect(utcStart).toBe("2026-09-14T15:00:00.000Z"); // JST 2026-09-15 00:00
    expect(utcEnd).toBe("2026-09-15T15:00:00.000Z"); // JST 2026-09-16 00:00
  });

  it("範囲の幅はちょうど24時間", () => {
    const { utcStart, utcEnd } = getJstCalendarDayUtcRange("2026-09-15T05:00:00Z");
    const diffMs = new Date(utcEnd).getTime() - new Date(utcStart).getTime();
    expect(diffMs).toBe(24 * 60 * 60 * 1000);
  });

  it("CAST(... AS DATE)相当の単純なUTC日付切り出しとは異なる境界になる（JST 00:50を含む）", () => {
    // JOB-00の予定実行時刻：JST 00:50 = UTC（前日）15:50
    const jobExecutedAtUtc = "2026-09-15T15:50:00.000Z"; // JST 2026-09-16 00:50
    const { utcStart, utcEnd } = getJstCalendarDayUtcRange(jobExecutedAtUtc);
    const executedMs = new Date(jobExecutedAtUtc).getTime();
    expect(executedMs).toBeGreaterThanOrEqual(new Date(utcStart).getTime());
    expect(executedMs).toBeLessThan(new Date(utcEnd).getTime());
  });
});
