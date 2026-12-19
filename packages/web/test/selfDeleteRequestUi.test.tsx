/**
 * 本人画面の削除申請UIのテスト（FR-604）。
 *
 * 【最重要】ワンクリックで削除申請が飛ばないこと。削除は取り消せない（FR-604
 * 「取り消しはできない」）ため、誤操作の防止が機能要件そのものである。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SelfCandidateList } from "../app/self/SelfCandidateList";
import type { CandidateApiResponse } from "@nicecatch/shared";

interface RecordedCall {
  method: string;
  url: string;
}

let calls: RecordedCall[] = [];
let failDeleteRequest = false;

function installFetchMock() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, url });

      if (/^\/api\/self\/candidates\/\d+\/delete-request$/.test(url) && method === "POST") {
        if (failDeleteRequest) return Response.json({ error: "Not Found" }, { status: 404 });
        return Response.json({ status: "deletion_requested" }, { status: 200 });
      }
      if (/^\/api\/self\/candidates\/\d+\/comments$/.test(url) && method === "GET") {
        return Response.json({ comments: [] }, { status: 200 });
      }
      throw new Error(`想定していないリクエスト: ${method} ${url}`);
    }),
  );
}

beforeEach(() => {
  calls = [];
  failDeleteRequest = false;
  installFetchMock();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

describe("FR-604：削除申請UI（確認ダイアログ）", () => {
  it("「このデータを削除する」を押しただけでは申請しない（ワンクリック実行の禁止）", async () => {
    const user = userEvent.setup();
    render(<SelfCandidateList initialCandidates={[makeCandidate()]} />);

    await user.click(screen.getByRole("button", { name: "このデータを削除する" }));

    // ダイアログが開くだけで、APIは呼ばれない。
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    // 候補も消えていない。
    expect(screen.getByText("テスト要約")).toBeInTheDocument();
  });

  it("確認ダイアログが、要件どおりの説明をすべて含む", async () => {
    const user = userEvent.setup();
    render(<SelfCandidateList initialCandidates={[makeCandidate()]} />);
    await user.click(screen.getByRole("button", { name: "このデータを削除する" }));

    const dialog = screen.getByRole("dialog");
    // (1) 削除申請であること
    expect(dialog).toHaveTextContent("削除の申請");
    // (2) 即時物理削除ではないこと
    expect(dialog).toHaveTextContent("いますぐ完全に消えるわけではありません");
    // (3) 保持期間経過後に物理削除されること
    expect(dialog).toHaveTextContent("保持期間（申請から7日）が過ぎると");
    // (4) 申請後に通常の候補一覧から表示されなくなること
    expect(dialog).toHaveTextContent("一覧に表示されなくなります");
    // (5) 取り消し機能がV1には存在しないこと
    expect(dialog).toHaveTextContent("取り消しは、現在のバージョンでは行えません");
    // (6) FR-604：管理者に見せたくないだけなら非表示で足りること
    expect(dialog).toHaveTextContent(
      "上司に見せたくないだけであれば、削除ではなく「上司に共有しない」で足ります",
    );
  });

  it("初期フォーカスはキャンセル側にある（開いた直後のEnterで削除されない）", async () => {
    const user = userEvent.setup();
    render(<SelfCandidateList initialCandidates={[makeCandidate()]} />);
    await user.click(screen.getByRole("button", { name: "このデータを削除する" }));

    expect(screen.getByRole("button", { name: "キャンセル" })).toHaveFocus();

    // そのままEnterを押してもキャンセルが押されるだけで、APIは呼ばれない。
    await user.keyboard("{Enter}");
    expect(calls).toHaveLength(0);
  });

  it("キャンセルするとダイアログが閉じ、候補は残る", async () => {
    const user = userEvent.setup();
    render(<SelfCandidateList initialCandidates={[makeCandidate()]} />);
    await user.click(screen.getByRole("button", { name: "このデータを削除する" }));
    await user.click(screen.getByRole("button", { name: "キャンセル" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("テスト要約")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it("「削除を申請する」を押すとAPIを呼び、成功後に一覧から消える", async () => {
    const user = userEvent.setup();
    render(<SelfCandidateList initialCandidates={[makeCandidate({ id: 42 })]} />);
    await user.click(screen.getByRole("button", { name: "このデータを削除する" }));
    await user.click(screen.getByRole("button", { name: "削除を申請する" }));

    expect(calls).toEqual([{ method: "POST", url: "/api/self/candidates/42/delete-request" }]);
    expect(screen.queryByText("テスト要約")).not.toBeInTheDocument();
    // 0件になったのでエンプティステートが出る（FR-607の文面）。
    expect(screen.getByText("今月はまだ見つかっていません。")).toBeInTheDocument();
  });

  it("申請が失敗した場合は一覧から消さず、利用者にエラーを表示する", async () => {
    const user = userEvent.setup();
    failDeleteRequest = true;
    render(<SelfCandidateList initialCandidates={[makeCandidate()]} />);
    await user.click(screen.getByRole("button", { name: "このデータを削除する" }));
    await user.click(screen.getByRole("button", { name: "削除を申請する" }));

    expect(screen.getByRole("alert")).toHaveTextContent("削除を申請できませんでした");
    expect(screen.getByText("テスト要約")).toBeInTheDocument();
    // 再試行できるようダイアログは開いたまま。
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("二重送信を防ぐ：失敗後にもう一度押せるが、1回の押下で1回しか送らない", async () => {
    const user = userEvent.setup();
    failDeleteRequest = true;
    render(<SelfCandidateList initialCandidates={[makeCandidate()]} />);
    await user.click(screen.getByRole("button", { name: "このデータを削除する" }));
    await user.click(screen.getByRole("button", { name: "削除を申請する" }));

    expect(calls.filter((c) => c.url.includes("delete-request"))).toHaveLength(1);
  });

  it("どの状態の候補でも削除申請ボタンを表示する（基本設計書2.2節「いずれの状態からも」）", () => {
    const statuses = [
      "pending_self_review",
      "visible_to_manager",
      "adopted",
      "hidden_by_self",
      "hidden_by_manager",
    ] as const;

    for (const status of statuses) {
      const { unmount } = render(
        <SelfCandidateList initialCandidates={[makeCandidate({ status })]} />,
      );
      expect(screen.getByRole("button", { name: "このデータを削除する" })).toBeInTheDocument();
      unmount();
    }
  });
});
