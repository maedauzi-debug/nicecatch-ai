/**
 * 非同期処理の小さなユーティリティ。
 *
 * sleep相当の実装が graphClient / teamsMessages / azureOpenAiClient の3箇所に
 * 重複していたため集約した。今後リトライ・レート制御を追加する際も、
 * 個別に書かずここを使うこと。
 */

/** 指定ミリ秒だけ待機する */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * リトライ時の待機時間を計算する（指数バックオフ）。
 * Retry-Afterヘッダ等でサーバーが待機時間を指定してきた場合はそれを優先する。
 *
 * @param attempt 0始まりの試行回数
 * @param retryAfterSeconds サーバー指定の待機秒数（あれば）
 */
export function calculateBackoffMs(attempt: number, retryAfterSeconds?: number): number {
  if (
    retryAfterSeconds !== undefined &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds > 0
  ) {
    return retryAfterSeconds * 1000;
  }
  // 1秒 → 2秒 → 4秒 → 8秒 …
  return 2 ** attempt * 1000;
}
