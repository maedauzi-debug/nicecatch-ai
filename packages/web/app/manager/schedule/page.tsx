/**
 * 管理者：1on1予定登録画面。
 * 対応：基本設計書 JOB-06節（1on1予定の取得元：NiceCatch内での管理者による手動登録）。
 *
 * 【スコープ】登録のみ。一覧表示・編集・削除は今回対象外（Q3=A確定）。
 * 対象メンバー選択UIを削除したため、mockCandidatesForManagerへの
 * 参照も不要になり削除した。
 */
import { SampleModeNav } from "@/lib/SampleModeNav";
import { OneOnOneScheduleForm } from "./OneOnOneScheduleForm";

export default function OneOnOneSchedulePage() {
  return (
    <>
      <SampleModeNav current="manager" />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10">
        <h1 className="text-lg font-semibold text-slate-900">1on1予定の登録</h1>
        <p className="mt-1 text-sm text-slate-500">
          登録した予定日の前日に、配下メンバーの確認待ちの内容をまとめて通知します。
        </p>
        <div className="mt-6">
          <OneOnOneScheduleForm />
        </div>
      </main>
    </>
  );
}
