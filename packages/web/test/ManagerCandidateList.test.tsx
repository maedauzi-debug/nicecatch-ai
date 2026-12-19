/**
 * 管理者一覧の実操作検証（指示書1節「管理者」の全項目）。
 *
 * 【検証手法の明記】これはブラウザでの目視操作ではなく、jsdom（DOM実装）上で
 * 実際のReactコンポーネントをレンダリングし、実際のクリックイベントを発火させて
 * 状態遷移を確認する自動テストである。実際のブラウザバイナリはこの環境の
 * ネットワーク制限によりダウンロードできなかったため（Playwright再試行で確認済み）、
 * この方法を代替手段として用いる。コンポーネントの実コード（useState・onClick）を
 * 実際に実行するという点で、静的HTML構造の確認より厳密である。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ManagerCandidateList } from "../app/manager/ManagerCandidateList";
import type { CandidateApiResponse } from "@nicecatch/shared";

// adopt/hideがAPI呼び出し（fetch）を伴うようになったため、
// 既存テストの前提条件としてfetchをモックする（アサーション内容は変更しない）。
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 })),
  );
});

function makeCandidate(overrides: Partial<CandidateApiResponse> = {}): CandidateApiResponse {
  return {
    id: 1,
    source: "teams",
    teamId: "team-1",
    channelId: "chan-1",
    messageId: "msg-1",
    signalType: "reaction",
    actorAadObjectId: "u1",
    actorDisplayName: "山田 太郎",
    counterpartUserIds: ["u2"],
    messageDate: "2026-08-05T09:00:00Z",
    detectedAt: "2026-08-06T02:00:00Z",
    categories: ["問題解決"],
    actionDetail: "テスト行動",
    summary: "テスト要約",
    evidenceText: "テスト根拠",
    confidence: "high",
    knowledgeCandidate: false,
    privacyLevel: "manager_and_self",
    status: "visible_to_manager",
    selfReviewDeadline: "2026-08-08T09:00:00Z",
    selfUseFlag: false,
    ...overrides,
  };
}

describe("FR-403：採用操作 — 操作前→操作→操作後", () => {
  it("「1on1資料に採用する」をクリックすると、対象候補がadopted状態になる", async () => {
    const user = userEvent.setup();
    render(<ManagerCandidateList initialCandidates={[makeCandidate({ id: 1 })]} />);

    // 操作前：採用ボタンが表示されている（＝まだ採用済みではない）
    expect(screen.getByRole("button", { name: "1on1資料に採用する" })).toBeInTheDocument();
    expect(screen.queryByText("採用済み")).not.toBeInTheDocument();

    // 操作：クリック
    await user.click(screen.getByRole("button", { name: "1on1資料に採用する" }));

    // 操作後：状態が"採用済み"表示に変わり、採用ボタンは消える
    expect(screen.getByText("採用済み")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "1on1資料に採用する" })).not.toBeInTheDocument();
  });
});

describe("FR-404：非表示理由 — 操作前→操作→操作後", () => {
  it("「非表示にする」をクリックすると理由選択UIが表示される", async () => {
    const user = userEvent.setup();
    render(<ManagerCandidateList initialCandidates={[makeCandidate({ id: 1 })]} />);

    // 操作前：理由選択UIは表示されていない
    expect(screen.queryByText("非表示にする理由を選んでください")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "非表示にする" }));

    // 操作後：理由選択UIが表示される
    expect(screen.getByText("非表示にする理由を選んでください")).toBeInTheDocument();
  });

  it("最重要：理由を選択しない限り、候補は非表示状態にならない", async () => {
    const user = userEvent.setup();
    render(<ManagerCandidateList initialCandidates={[makeCandidate({ id: 1 })]} />);

    await user.click(screen.getByRole("button", { name: "非表示にする" }));

    // 理由選択UIは出ているが、まだ何も選んでいない
    expect(screen.getByText("非表示にする理由を選んでください")).toBeInTheDocument();
    // 状態は変化していない（採用・非表示ボタンがまだ両方存在する＝pending状態のまま）
    expect(screen.getByRole("button", { name: "1on1資料に採用する" })).toBeInTheDocument();
    expect(screen.queryByText("非表示済み")).not.toBeInTheDocument();
  });

  it("理由を選択すると、候補が非表示状態になる", async () => {
    const user = userEvent.setup();
    render(<ManagerCandidateList initialCandidates={[makeCandidate({ id: 1 })]} />);

    await user.click(screen.getByRole("button", { name: "非表示にする" }));
    await user.click(screen.getByRole("button", { name: "対象外" }));

    // 操作後：非表示済み表示になり、採用・非表示ボタンは消える
    expect(screen.getByText("非表示済み")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "1on1資料に採用する" })).not.toBeInTheDocument();
  });
});

describe("FR-407：一括採用 — 操作前→操作→操作後", () => {
  it("複数候補をチェックでき、選択件数がボタンに反映される", async () => {
    const user = userEvent.setup();
    render(
      <ManagerCandidateList
        initialCandidates={[
          makeCandidate({ id: 1, actorDisplayName: "山田 太郎" }),
          makeCandidate({ id: 2, actorDisplayName: "鈴木 一郎" }),
          makeCandidate({ id: 3, actorDisplayName: "田中 美咲" }),
        ]}
      />,
    );

    // 操作前：一括採用ボタンはまだ表示されていない（何も選択していないため）
    expect(screen.queryByText(/選択した\d+件を採用する/)).not.toBeInTheDocument();

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);

    await user.click(checkboxes[0]!);
    await user.click(checkboxes[1]!);

    // 操作後：選択件数（2件）が正しくボタンに反映される
    expect(screen.getByRole("button", { name: "選択した2件を採用する" })).toBeInTheDocument();
  });

  it("最重要：「選択したN件を採用する」で、選択した候補だけが採用状態になる", async () => {
    const user = userEvent.setup();
    render(
      <ManagerCandidateList
        initialCandidates={[
          makeCandidate({ id: 1, actorDisplayName: "山田 太郎" }),
          makeCandidate({ id: 2, actorDisplayName: "鈴木 一郎" }),
        ]}
      />,
    );

    const checkboxes = screen.getAllByRole("checkbox");
    await user.click(checkboxes[0]!); // 山田のみ選択

    await user.click(screen.getByRole("button", { name: "選択した1件を採用する" }));

    // 山田は採用済みになる
    const listItems = screen.getAllByRole("listitem");
    expect(within(listItems[0]!).getByText("採用済み")).toBeInTheDocument();
    // 鈴木は採用されていない（採用ボタンがまだ残っている）
    expect(
      within(listItems[1]!).getByRole("button", { name: "1on1資料に採用する" }),
    ).toBeInTheDocument();
  });
});
