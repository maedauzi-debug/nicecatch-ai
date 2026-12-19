"use client";

/**
 * 1on1予定登録フォーム。
 *
 * 【の修正】監査で、対象メンバー選択UIが実際にはサーバーへ
 * 送信されず、DBにも保存されない（機能しない）ことが判明したため削除した
 * （人間判断：対象メンバーを保存しないという既定仕様〈Q1=B〉を尊重し、UI側を
 * それに合わせる形で修正）。
 *
 * 本機能は「管理者本人の1on1予定日を登録する」機能として、予定日・登録ボタン・
 * 登録結果のみで構成する。
 *
 * 【編集・削除】今回は未実装（Q3=A確定、後続で検討）。
 */
import { useState } from "react";

export function OneOnOneScheduleForm() {
  const [scheduleDate, setScheduleDate] = useState("");
  const [status, setStatus] = useState<"idle" | "submitting" | "done" | "error">("idle");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("submitting");
    try {
      const res = await fetch("/api/manager/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleDate }),
      });
      setStatus(res.ok ? "done" : "error");
    } catch {
      setStatus("error");
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-lg border border-slate-200 bg-white p-6"
    >
      <div>
        <label htmlFor="scheduleDate" className="block text-sm font-medium text-slate-700">
          予定日
        </label>
        <input
          id="scheduleDate"
          type="date"
          required
          value={scheduleDate}
          onChange={(e) => setScheduleDate(e.target.value)}
          className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
      </div>
      <button
        type="submit"
        disabled={status === "submitting"}
        className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        登録する
      </button>
      {status === "done" && <p className="text-sm text-green-700">1on1予定を登録しました。</p>}
      {status === "error" && <p className="text-sm text-red-700">登録に失敗しました。</p>}
    </form>
  );
}
