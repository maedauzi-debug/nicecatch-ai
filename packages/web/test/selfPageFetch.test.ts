/**
 * self/page.tsxのfetchSelfCandidatesテスト。
 * 検証手法の注記はmanagerPageFetch.test.tsを参照。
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

describe("fetchSelfCandidates", () => {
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
    const { fetchSelfCandidates } = await import("../app/self/page");

    const result = await fetchSelfCandidates();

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
    const { fetchSelfCandidates } = await import("../app/self/page");

    const result = await fetchSelfCandidates();

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.candidates).toEqual([]);
    }
  });

  it("未認証（401）時：例外を投げずok=falseを返す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })),
    );
    const { fetchSelfCandidates } = await import("../app/self/page");

    const result = await fetchSelfCandidates();

    expect(result.ok).toBe(false);
  });

  it("fetch自体が例外を投げた場合：異常終了せずok=falseを返す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network error");
      }),
    );
    const { fetchSelfCandidates } = await import("../app/self/page");

    const result = await fetchSelfCandidates();

    expect(result.ok).toBe(false);
  });

  it("Cookieヘッダーがfetchへ転送される", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ candidates: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { fetchSelfCandidates } = await import("../app/self/page");

    await fetchSelfCandidates();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/self/candidates"),
      expect.objectContaining({ headers: { cookie: "session=abc123" } }),
    );
  });
});
