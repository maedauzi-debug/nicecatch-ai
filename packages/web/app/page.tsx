import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-4 py-10 text-center">
      <h1 className="text-2xl font-semibold text-slate-900">NiceCatch AI</h1>
      <p className="mt-3 text-slate-600">
        Teams上の感謝・貢献シグナルを可視化し、1on1を支援するツールです
      </p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <Link
          href="/self"
          className="rounded-md bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          本人画面を見る
        </Link>
        <Link
          href="/manager"
          className="rounded-md border border-slate-300 px-4 py-2 text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400"
        >
          管理者画面を見る
        </Link>
      </div>
    </main>
  );
}
