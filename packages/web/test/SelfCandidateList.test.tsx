/**
 * 本人一覧の実操作検証（指示書1節「本人」の全項目）。
 * 検証手法の注記はManagerCandidateList.test.tsxを参照。
 *
 * 振り返りフラグ（FR-602）・コメント（FR-603）・
 * 共有停止と解除（FR-606）は、これまでコンポーネントのstateだけを書き換えていたが、
 * サーバーへ永続化する実装に変更された。そのためこのテストでもfetchを差し替え、
 * 「APIを正しいメソッド・URL・bodyで呼ぶこと」と「成功応答を受けてから画面が変わること」
 * の両方を検証する（以前は後者だけを検証していた）。
 * あわせて、API失敗時に画面を更新しないこと（DB状態との食い違いを残さないこと）も検証する。
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SelfCandidateList } from "../app/self/SelfCandidateList";
import type { CandidateApiResponse, CandidateComment } from "@nicecatch/shared";

type SelfCandidate = CandidateApiResponse;

/** fetchへ渡されたリクエストの記録（メソッド・URL・body） */
interface RecordedCall {
  method: string;
  url: string;
  body?: unknown;
}

let calls: RecordedCall[] = [];
/** 疑似サーバー側のコメント保持（候補IDごと） */
let serverComments: Map<number, CandidateComment[]>;
/** trueの間、すべての書き込みAPIが500を返す（失敗時の挙動の検証用） */
let failWrites = false;

/**
 * 本人APIの疑似サーバー。実装が呼ぶエンドポイントだけを扱い、未知のURLは明示的に
 * 失敗させる（テストが気づかないうちに別のエンドポイントを叩き始めないようにするため）。
 */
function installFetchMock() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ method, url, body });

      const commentsMatch = /^\/api\/self\/candidates\/(\d+)\/comments$/.exec(url);
      if (commentsMatch) {
        const id = Number(commentsMatch[1]);
        if (method === "GET") {
          return Response.json({ comments: serverComments.get(id) ?? [] }, { status: 200 });
        }
        if (method === "POST") {
          if (failWrites) return Response.json({ error: "Internal" }, { status: 500 });
          const list = serverComments.get(id) ?? [];
          list.push({
            authorType: "self",
            authorAadObjectId: "u1",
            commentText: (body as { commentText: string }).commentText,
            createdAt: "2026-08-07T00:00:00Z",
          });
          serverComments.set(id, list);
          return Response.json({ authorType: "self" }, { status: 201 });
        }
      }

      if (/^\/api\/self\/candidates\/\d+\/self-use$/.test(url) && method === "POST") {
        if (failWrites) return Response.json({ error: "Internal" }, { status: 500 });
        return Response.json(
          { selfUseFlag: (body as { selfUseFlag: boolean }).selfUseFlag },
          {
            status: 200,
          },
        );
      }
      if (/^\/api\/self\/candidates\/\d+\/hide$/.test(url) && method === "POST") {
        if (failWrites) return Response.json({ error: "Internal" }, { status: 500 });
        return Response.json({ status: "hidden_by_self" }, { status: 200 });
      }
      if (/^\/api\/self\/candidates\/\d+\/unhide$/.test(url) && method === "POST") {
        if (failWrites) return Response.json({ error: "Internal" }, { status: 500 });
        return Response.json({ status: "visible_to_manager" }, { status: 200 });
      }

      throw new Error(`想定していないリクエスト: ${method} ${url}`);
    }),
  );
}

beforeEach(() => {
  calls = [];
  serverComments = new Map();
  failWrites = false;
  installFetchMock();
  // 失敗時のconsole.errorはテスト出力を汚すだけなので黙らせる（挙動は別途検証する）。
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeCandidate(overrides: Partial<SelfCandidate> = {}): SelfCandidate {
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

describe("FR-602：振り返りに使うフラグ — 操作前→操作→操作後", () => {
  it("ONにできる（APIへ selfUseFlag: true を送り、成功後に画面が変わる）", async () => {
    const user = userEvent.setup();
    render(<SelfCandidateList initialCandidates={[makeCandidate({ selfUseFlag: false })]} />);

    const checkbox = screen.getByRole("checkbox", { name: "振り返りに使う" });
    // 操作前：OFF
    expect(checkbox).not.toBeChecked();

    await user.click(checkbox);

    // 操作後：ON
    expect(checkbox).toBeChecked();
    // サーバーへ永続化を依頼していることを確認する（以前はstateだけを書き換えていた）
    expect(calls).toEqual([
      { method: "POST", url: "/api/self/candidates/1/self-use", body: { selfUseFlag: true } },
    ]);
  });

  it("再度クリックするとOFFに戻せる（トグル動作の確認）", async () => {
    const user = userEvent.setup();
    render(<SelfCandidateList initialCandidates={[makeCandidate({ selfUseFlag: true })]} />);

    const checkbox = screen.getByRole("checkbox", { name: "振り返りに使う" });
    expect(checkbox).toBeChecked();

    await user.click(checkbox);

    expect(checkbox).not.toBeChecked();
    expect(calls[0]!.body).toEqual({ selfUseFlag: false });
  });

  it("APIが失敗した場合は画面を更新しない（DB状態との食い違いを残さない）", async () => {
    const user = userEvent.setup();
    failWrites = true;
    render(<SelfCandidateList initialCandidates={[makeCandidate({ selfUseFlag: false })]} />);

    const checkbox = screen.getByRole("checkbox", { name: "振り返りに使う" });
    await user.click(checkbox);

    expect(checkbox).not.toBeChecked();
  });
});

describe("FR-603：コメント追記 — 操作前→操作→操作後", () => {
  it("コメントを入力でき、追記後に一覧へ反映される", async () => {
    const user = userEvent.setup();
    render(<SelfCandidateList initialCandidates={[makeCandidate({ id: 1 })]} />);

    // 操作前：コメントは表示されていない
    expect(screen.queryByText("この対応、助かりました")).not.toBeInTheDocument();

    // 操作：入力欄を開いて入力・送信
    await user.click(screen.getByRole("button", { name: "コメントを追記" }));
    const input = screen.getByPlaceholderText("コメントを入力");
    await user.type(input, "この対応、助かりました");
    await user.click(screen.getByRole("button", { name: "追記する" }));

    // 操作後：一覧にコメントが反映される
    expect(screen.getByText(/この対応、助かりました/)).toBeInTheDocument();
    // 入力欄は空に戻り、閉じている
    expect(screen.queryByPlaceholderText("コメントを入力")).not.toBeInTheDocument();

    // 保存（POST）したうえで、保存結果を取り直して（GET）表示していることを確認する。
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /api/self/candidates/1/comments",
      "POST /api/self/candidates/1/comments",
      "GET /api/self/candidates/1/comments",
    ]);
  });

  it("空文字のコメントは追記されない（APIも呼ばない）", async () => {
    const user = userEvent.setup();
    render(<SelfCandidateList initialCandidates={[makeCandidate({ id: 1 })]} />);

    await user.click(screen.getByRole("button", { name: "コメントを追記" }));
    await user.click(screen.getByRole("button", { name: "追記する" }));

    // 何も追加されていないため、コメント表示のリスト項目自体が現れない
    expect(screen.queryByText(/あなたのコメント/)).not.toBeInTheDocument();
    // コメント欄を開いたときのGETのみで、POSTは発生しない
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("保存済みコメントは、コメント欄を開いたときにAPIから読み込まれる", async () => {
    const user = userEvent.setup();
    serverComments.set(1, [
      {
        authorType: "self",
        authorAadObjectId: "u1",
        commentText: "前回のセッションで書いたメモ",
        createdAt: "2026-08-06T00:00:00Z",
      },
    ]);
    render(<SelfCandidateList initialCandidates={[makeCandidate({ id: 1 })]} />);

    expect(screen.queryByText(/前回のセッションで書いたメモ/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "コメントを追記" }));

    expect(screen.getByText(/前回のセッションで書いたメモ/)).toBeInTheDocument();
  });

  it("APIが失敗した場合はコメントを一覧へ反映しない", async () => {
    const user = userEvent.setup();
    failWrites = true;
    render(<SelfCandidateList initialCandidates={[makeCandidate({ id: 1 })]} />);

    await user.click(screen.getByRole("button", { name: "コメントを追記" }));
    await user.type(screen.getByPlaceholderText("コメントを入力"), "保存できないコメント");
    await user.click(screen.getByRole("button", { name: "追記する" }));

    expect(screen.queryByText(/保存できないコメント/)).not.toBeInTheDocument();
  });
});

describe("FR-609：全データエクスポート — 操作前→操作→操作後", () => {
  it("エクスポートを実行すると、実際にダウンロード用のBlobが生成され、内容が現在のデータと一致する", async () => {
    const user = userEvent.setup();
    const candidate = makeCandidate({ id: 42, summary: "エクスポート検証用の要約" });

    // jsdomにはBlobダウンロードの実行環境がないため、実際にAnchor要素のclick()が
    // 呼ばれること・URL.createObjectURLに渡されたBlobの中身を捕捉して検証する。
    // これにより「ダウンロード処理が実際に発火し、正しいデータを積んでいるか」を確認する
    // （ファイルシステムへの実書き込みまではjsdom環境の限界で検証できない。後述の限界に明記）。
    let capturedBlob: Blob | undefined;
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      capturedBlob = blob as Blob;
      return "blob:mock-url";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<SelfCandidateList initialCandidates={[candidate]} />);

    // 操作前：まだcreateObjectURLは呼ばれていない
    expect(capturedBlob).toBeUndefined();

    await user.click(screen.getByRole("button", { name: "全データをエクスポート" }));

    // 操作後：Blobが生成され、aタグのclickが実行された（＝ダウンロードが発火した）
    expect(capturedBlob).toBeDefined();
    expect(capturedBlob!.type).toBe("application/json");
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // Blobの中身が、画面に表示されているデータと一致するか検証する
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsText(capturedBlob!);
    });
    const parsed = JSON.parse(text) as SelfCandidate[];
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.id).toBe(42);
    expect(parsed[0]!.summary).toBe("エクスポート検証用の要約");
  });

  it("振り返りフラグやコメントを操作した後にエクスポートすると、その変更が反映される", async () => {
    const user = userEvent.setup();
    let capturedBlob: Blob | undefined;
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      capturedBlob = blob as Blob;
      return "blob:mock-url";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(
      <SelfCandidateList initialCandidates={[makeCandidate({ id: 7, selfUseFlag: false })]} />,
    );

    // 振り返りフラグをONにする
    await user.click(screen.getByRole("checkbox", { name: "振り返りに使う" }));
    // エクスポート
    await user.click(screen.getByRole("button", { name: "全データをエクスポート" }));

    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsText(capturedBlob!);
    });
    const parsed = JSON.parse(text) as SelfCandidate[];
    // 操作後の状態（selfUseFlag: true）がエクスポート内容に反映されていることを確認
    expect(parsed[0]!.selfUseFlag).toBe(true);
  });
});

describe("FR-606：本人による共有停止と解除 — 操作前→操作→操作後", () => {
  it("ケースA：pending_self_reviewの候補で操作すると、hidden_by_selfへ遷移する", async () => {
    const user = userEvent.setup();
    render(
      <SelfCandidateList
        initialCandidates={[makeCandidate({ id: 1, status: "pending_self_review" })]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "上司に共有しない" }));

    // サーバーへ永続化を依頼していることを確認する。
    // これが無いと、画面上は隠れてもJOB-05が3日後にvisible_to_managerへ公開してしまう。
    expect(calls).toEqual([
      { method: "POST", url: "/api/self/candidates/1/hide", body: undefined },
    ]);

    // ケースB：操作後もデータは削除されず、本人画面に引き続き表示される
    // （要件定義書FR-606「非表示にしてもデータは残り、本人はいつでも閲覧できる」）
    expect(screen.getByText("テスト要約")).toBeInTheDocument();
    // 操作後は同じ候補に対する「上司に共有しない」ボタンが消え、解除ボタンに替わる
    expect(screen.queryByRole("button", { name: "上司に共有しない" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "共有停止を解除する" })).toBeInTheDocument();
  });

  it("APIが失敗した場合は画面を更新しない（隠せたと誤認させない）", async () => {
    const user = userEvent.setup();
    failWrites = true;
    render(
      <SelfCandidateList
        initialCandidates={[makeCandidate({ id: 1, status: "pending_self_review" })]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "上司に共有しない" }));

    // 失敗したので状態は変わらず、ボタンも残り続ける（再試行できる）
    expect(screen.getByRole("button", { name: "上司に共有しない" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "共有停止を解除する" })).not.toBeInTheDocument();
  });

  it("解除：hidden_by_selfの候補を解除するとvisible_to_managerへ戻る", async () => {
    const user = userEvent.setup();
    render(
      <SelfCandidateList
        initialCandidates={[makeCandidate({ id: 9, status: "hidden_by_self" })]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "共有停止を解除する" }));

    expect(calls).toEqual([
      { method: "POST", url: "/api/self/candidates/9/unhide", body: undefined },
    ]);
    // 解除後は再び「上司に共有しない」が選べる状態（visible_to_manager）になる
    expect(screen.queryByRole("button", { name: "共有停止を解除する" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "上司に共有しない" })).toBeInTheDocument();
  });

  it("操作できる状態：pending_self_review・visible_to_manager・adoptedでは共有停止ボタンを表示する", () => {
    // 以前はpending_self_reviewのみボタンを表示していたが、
    // 要件定義書の意思決定表（項番1・9）「期間経過後も本人はいつでも非表示にできる」と
    // 基本設計書2.3節の状態定義表（visible_to_manager・adoptedの本人操作に「非表示」）に
    // 合わせ、確認期間後・採用後も操作できるようにした。
    for (const status of ["pending_self_review", "visible_to_manager", "adopted"] as const) {
      const { unmount } = render(
        <SelfCandidateList initialCandidates={[makeCandidate({ id: 1, status })]} />,
      );
      expect(screen.getByRole("button", { name: "上司に共有しない" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "共有停止を解除する" })).not.toBeInTheDocument();
      unmount();
    }
  });

  it("操作できない状態：hidden_by_managerでは共有停止・解除のどちらのボタンも表示しない", () => {
    // 管理者が理由を付けて非表示にした候補（hide_reason_typeを保持）を本人操作で
    // 上書きしないため（FR-404・FR-408との整合）。
    render(
      <SelfCandidateList
        initialCandidates={[makeCandidate({ id: 3, status: "hidden_by_manager" })]}
      />,
    );

    expect(screen.queryByRole("button", { name: "上司に共有しない" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "共有停止を解除する" })).not.toBeInTheDocument();
  });

  it("hidden_by_selfでは解除ボタンのみを表示する", () => {
    render(
      <SelfCandidateList
        initialCandidates={[makeCandidate({ id: 4, status: "hidden_by_self" })]}
      />,
    );

    expect(screen.queryByRole("button", { name: "上司に共有しない" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "共有停止を解除する" })).toBeInTheDocument();
  });

  it("条件4：hidden_by_self後も候補データ自体は残っている（削除ではない）", async () => {
    const user = userEvent.setup();
    render(
      <SelfCandidateList
        initialCandidates={[
          makeCandidate({ id: 1, status: "pending_self_review", summary: "消えないはずの要約" }),
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "上司に共有しない" }));

    // 一覧から消えていない（EmptyStateが表示されていない）ことを確認
    expect(screen.queryByText("今月はまだ見つかっていません。")).not.toBeInTheDocument();
    expect(screen.getByText("消えないはずの要約")).toBeInTheDocument();
  });

  it("本人画面には管理者コメントを表示しない（可視範囲は要件に記載がないため安全側）", async () => {
    const user = userEvent.setup();
    serverComments.set(1, [
      {
        authorType: "manager",
        authorAadObjectId: "manager-oid",
        commentText: "上司だけが見るメモ",
        createdAt: "2026-08-06T00:00:00Z",
      },
      {
        authorType: "self",
        authorAadObjectId: "u1",
        commentText: "自分のメモ",
        createdAt: "2026-08-06T01:00:00Z",
      },
    ]);
    render(<SelfCandidateList initialCandidates={[makeCandidate({ id: 1 })]} />);

    await user.click(screen.getByRole("button", { name: "コメントを追記" }));

    expect(screen.getByText(/自分のメモ/)).toBeInTheDocument();
    expect(screen.queryByText(/上司だけが見るメモ/)).not.toBeInTheDocument();
  });
});
