import "@testing-library/jest-dom/vitest";

/**
 * Web認証（lib/auth.ts）は、Web専用のApp Registrationの設定
 * （AZURE_CLIENT_ID_WEB / AZURE_CLIENT_SECRET_WEB）が未設定の場合、読み込み時に
 * 明確なエラーを投げる（Fail-fast）。lib/auth.tsを間接的に読み込むテスト
 * （fetchCandidatesFromApi経由等）のために、テスト用のダミー値を設定する。
 * functions側のTriggerテストが*_JOB01等を設定するのと同じ方式で、実在の値は使わない。
 * 値そのものを検証するテスト（authAccountLinking.test.ts）は、自分で上書きする。
 */
process.env.AZURE_CLIENT_ID_WEB ??= "test-web-client-id";
process.env.AZURE_CLIENT_SECRET_WEB ??= "test-web-client-secret";
