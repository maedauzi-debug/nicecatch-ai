/**
 * manager/page.tsxのfetchManagerCandidatesテスト。
 *
 * 【検証範囲】next/headers（Server Component専用API）はこのテスト環境
 * （jsdom）では実行できないため、モックする。ロジック自体（fetch呼び出し・
 * Cookie転送・エラー時のフォールバック）を検証する。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => {
    const map = new Map([
      ["host", "localhost:3000"],
      ["cookie", "session=abc123"],
    ]);
    return { get: (key: string) => map.get(key) ?? null };
  }),
}));

describe("fetchManagerCandidates", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("API成功時：candidatesを返す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ candidates: [{ id: 1, actorDisplayName: "山田 太郎" }] }), {
            status: 200,
          }),
      ),
    );
    const { fetchManagerCandidates } = await import("../app/manager/page");

    const result = await fetchManagerCandidates();

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.candidates).toHaveLength(1);
    }
  });

  it("APIが空配列を返した場合：正常にok=trueで空配列を返す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ candidates: [] }), { status: 200 })),
    );
    const { fetchManagerCandidates } = await import("../app/manager/page");

    const result = await fetchManagerCandidates();

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.candidates).toEqual([]);
    }
  });

  it("APIエラー時：例外を投げずok=falseを返す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })),
    );
    const { fetchManagerCandidates } = await import("../app/manager/page");

    const result = await fetchManagerCandidates();

    expect(result.ok).toBe(false);
  });

  it("fetch自体が例外を投げた場合：異常終了せずok=falseを返す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network error");
      }),
    );
    const { fetchManagerCandidates } = await import("../app/manager/page");

    const result = await fetchManagerCandidates();

    expect(result.ok).toBe(false);
  });

  it("Cookieヘッダーがfetchへ転送される", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ candidates: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { fetchManagerCandidates } = await import("../app/manager/page");

    await fetchManagerCandidates();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/manager/candidates"),
      expect.objectContaining({ headers: { cookie: "session=abc123" } }),
    );
  });
});
