/**
 * 日付ユーティリティ。
 * 対応：要件定義書 FR-606（暦日3日。営業日ではない）
 *
 * 【タイムゾーンの扱い】システム内部の日時はすべてUTC（ISO 8601、末尾Z）で保持する。
 * ただし本人確認期間の「日数」は利用者の生活時間（日本時間）で数える必要があるため、
 * 期限の計算だけはJST基準で行う。UTCのまま日数を足すと、JST深夜に生成された候補の
 * 期限が意図とずれる（UTC上は前日扱いになる）ため。
 */

/** 日本標準時のUTCからのオフセット（分）。日本にサマータイムはないため固定値でよい */
const JST_OFFSET_MINUTES = 9 * 60;

/** ISO 8601文字列に暦日を加算した、新しいISO 8601文字列を返す */
export function addCalendarDays(isoDateTime: string, days: number): string {
  const date = new Date(isoDateTime);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

/**
 * 指定したUTC時刻が属する「JSTの暦日」の範囲を、UTCのISO 8601文字列で返す
 * （JOB-00→JOB-01依存制御「方式B」。JOB-01がJST当日のJOB-00
 * 実行記録をT_BATCH_LOGから検索する際に使う）。
 *
 * 例：nowIsoが「2026-09-15T15:30:00Z」（UTC。JST 2026-09-16 00:30）の場合、
 * JSTの暦日は2026-09-16であり、その範囲は
 *   utcStart = 2026-09-15T15:00:00.000Z（JST 2026-09-16 00:00:00）
 *   utcEnd   = 2026-09-16T15:00:00.000Z（JST 2026-09-17 00:00:00）
 * を返す。CAST(... AS DATE)のようなUTC基準の日付切り出しは使わない
 * （UTCとJSTの日付境界がずれるため、誤りと確認済み）。
 */
export function getJstCalendarDayUtcRange(nowIso: string): { utcStart: string; utcEnd: string } {
  const nowUtc = new Date(nowIso);
  // いったんJSTの壁時計時刻へ変換し、その日の00:00:00（JST）を求める
  const jstMs = nowUtc.getTime() + JST_OFFSET_MINUTES * 60_000;
  const jstDayStart = new Date(jstMs);
  jstDayStart.setUTCHours(0, 0, 0, 0);

  // JSTの壁時計時刻をUTCへ戻す
  const utcStartMs = jstDayStart.getTime() - JST_OFFSET_MINUTES * 60_000;
  const utcStart = new Date(utcStartMs).toISOString();
  const utcEnd = new Date(utcStartMs + 24 * 60 * 60_000).toISOString();

  return { utcStart, utcEnd };
}

/**
 * 本人確認期間の期限を計算する（FR-606）。
 *
 * 【なぜ単純な「N日後の同時刻」ではないか】
 * バッチは深夜（既定01:00 JST）に動くため、単純に生成時刻へ日数を足すと
 * 期限も深夜になる。すると本人にとっては「3日目の日中に確認しようとしたら、
 * その日の未明に既に上司へ公開されていた」という体験になり、
 * 実質的な確認機会が2日分しかない。
 *
 * そこで期限は「N日後の指定時刻（既定18:00 JST）」とする。
 * これにより、生成が深夜でも昼でも、本人は期限日の終業時刻まで確認できる。
 *
 * @param generatedAtIso 候補の生成日時（UTCのISO 8601）
 * @param days 確認期間の日数（M_SYSTEM_PARAM.self_review_period_days。既定3）
 * @param deadlineHourJst 期限とする時刻（JSTの時。既定18時）
 * @returns 期限（UTCのISO 8601）
 */
export function calculateSelfReviewDeadline(
  generatedAtIso: string,
  days: number,
  deadlineHourJst = 18,
): string {
  const generatedUtc = new Date(generatedAtIso);

  // いったんJSTの壁時計時刻に変換して日付を進める
  const jstMs = generatedUtc.getTime() + JST_OFFSET_MINUTES * 60_000;
  const jst = new Date(jstMs);
  jst.setUTCDate(jst.getUTCDate() + days);
  jst.setUTCHours(deadlineHourJst, 0, 0, 0);

  // JSTの壁時計時刻をUTCへ戻す
  return new Date(jst.getTime() - JST_OFFSET_MINUTES * 60_000).toISOString();
}
