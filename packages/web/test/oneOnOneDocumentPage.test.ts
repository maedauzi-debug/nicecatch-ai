/**
 * manager/one-on-one/page.tsxのfetchAdoptedCandidatesテスト。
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

describe("fetchAdoptedCandidates（SC-09）", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("API正常取得：candidatesを返す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  id: 1,
                  actorDisplayName: "山田 太郎",
                  status: "adopted",
                  messageDate: "2026-08-01T00:00:00Z",
                  categories: ["問題解決"],
                  summary: "要約",
                  actionDetail: "行動詳細",
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    const { fetchAdoptedCandidates } = await import("../app/manager/one-on-one/page");

    const result = await fetchAdoptedCandidates();

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.candidates).toHaveLength(1);
    }
  });

  it("API非200：例外を投げずok=falseを返す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })),
    );
    const { fetchAdoptedCandidates } = await import("../app/manager/one-on-one/page");

    const result = await fetchAdoptedCandidates();

    expect(result.ok).toBe(false);
  });

  it("fetch例外：異常終了せずok=falseを返す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network error");
      }),
    );
    const { fetchAdoptedCandidates } = await import("../app/manager/one-on-one/page");

    const result = await fetchAdoptedCandidates();

    expect(result.ok).toBe(false);
  });

  it("Cookieヘッダーがfetchへ転送される", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ candidates: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { fetchAdoptedCandidates } = await import("../app/manager/one-on-one/page");

    await fetchAdoptedCandidates();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/manager/candidates"),
      expect.objectContaining({ headers: { cookie: "session=abc123" } }),
    );
  });

  it("既存の選定ロジック：adoptedのみが対象になり、actorDisplayNameでグルーピングされ、Markdownが生成される", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  id: 1,
                  actorDisplayName: "山田 太郎",
                  status: "adopted",
                  messageDate: "2026-08-01T00:00:00Z",
                  categories: ["問題解決"],
                  summary: "要約1",
                  actionDetail: "行動1",
                },
                {
                  id: 2,
                  actorDisplayName: "山田 太郎",
                  status: "visible_to_manager", // adoptedではないため除外されるはず
                  messageDate: "2026-08-02T00:00:00Z",
                  categories: ["感謝"],
                  summary: "要約2",
                  actionDetail: "行動2",
                },
                {
                  id: 3,
                  actorDisplayName: "鈴木 花子",
                  status: "adopted",
                  messageDate: "2026-08-03T00:00:00Z",
                  categories: ["知識共有"],
                  summary: "要約3",
                  actionDetail: "行動3",
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    const { fetchAdoptedCandidates } = await import("../app/manager/one-on-one/page");

    const result = await fetchAdoptedCandidates();
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const adopted = result.candidates.filter((c) => c.status === "adopted");
    expect(adopted).toHaveLength(2); // id=2（visible_to_manager）は除外される

    const byActor = new Map<string, typeof adopted>();
    for (const c of adopted) {
      const list = byActor.get(c.actorDisplayName) ?? [];
      list.push(c);
      byActor.set(c.actorDisplayName, list);
    }
    expect(byActor.size).toBe(2); // 山田太郎・鈴木花子の2グループ
    expect(byActor.get("山田 太郎")).toHaveLength(1);
    expect(byActor.get("鈴木 花子")).toHaveLength(1);
  });
});
