/**
 * ログイン画面。
 *
 * 【スコープ】NiceCatchの名称・簡単な説明・「Microsoftでログイン」ボタン・
 * エラー時の最低限の表示、これだけを持つ。装飾・アニメーションは追加しない
 * （既存トップページ app/page.tsx の構成を踏襲）。
 *
 * 【callbackURL】ハードコードせず、redirectQueryパラメータ（呼び出し元の
 * self/manager/page.tsxが指定する、遷移元パス）をそのまま使う。指定がなければ
 * トップページへ戻す。BETTER_AUTH_URL等、Azure本番URLをこのファイルへ埋め込む
 * ことはしない（authClientがbaseURL未指定時にブラウザの現在オリジンを使うため）。
 */
"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";

function LoginForm() {
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  async function handleMicrosoftSignIn() {
    setError(null);
    setIsLoading(true);
    const redirectTo = searchParams.get("redirect") || "/";
    const result = await authClient.signIn.social({
      provider: "microsoft",
      callbackURL: redirectTo,
    });
    if (result.error) {
      setError("ログインの開始に失敗しました。時間をおいて再度お試しください。");
      setIsLoading(false);
    }
    // 成功時はBetter Authがブラウザをリダイレクトするため、ここでは何もしない。
  }

  return (
    <>
      <button
        type="button"
        onClick={handleMicrosoftSignIn}
        disabled={isLoading}
        className="mt-6 rounded-md bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
      >
        {isLoading ? "ログイン画面へ移動しています…" : "Microsoftでログイン"}
      </button>

      {error && (
        <p className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}
    </>
  );
}

export default function LoginPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-4 py-10 text-center">
      <h1 className="text-2xl font-semibold text-slate-900">NiceCatch AI</h1>
      <p className="mt-3 text-slate-600">
        Teams上の感謝・貢献シグナルを可視化し、1on1を支援するツールです
      </p>

      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
