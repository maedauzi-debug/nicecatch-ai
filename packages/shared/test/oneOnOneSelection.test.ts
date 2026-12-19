import { describe, it, expect } from "vitest";
import {
  selectCandidatesForOneOnOne,
  type SelectableCandidate,
} from "../src/lib/oneOnOneSelection";

function makeCandidate(id: number, date: string, categories: string[]): SelectableCandidate {
  return { candidateId: id, messageDate: date, categories };
}

describe("selectCandidatesForOneOnOne", () => {
  it("新しい順に並べ、maxCount件で機械的に切る", () => {
    const candidates = [
      makeCandidate(1, "2026-07-01", ["問題解決"]),
      makeCandidate(2, "2026-07-05", ["支援・フォロー"]),
      makeCandidate(3, "2026-07-03", ["知識共有"]),
    ];
    const result = selectCandidatesForOneOnOne(candidates, 2);
    expect(result.map((c) => c.candidateId)).toEqual([2, 3]); // 07-05, 07-03の順
  });

  it("同一カテゴリが連続する場合は間引く", () => {
    const candidates = [
      makeCandidate(1, "2026-07-05", ["問題解決"]),
      makeCandidate(2, "2026-07-04", ["問題解決"]), // 直前と同カテゴリ → スキップ
      makeCandidate(3, "2026-07-03", ["知識共有"]), // カテゴリが違うので採用
      makeCandidate(4, "2026-07-02", ["問題解決"]),
    ];
    const result = selectCandidatesForOneOnOne(candidates, 3);
    // 1(問題解決)→2はスキップ→3(知識共有)→4(問題解決、直前は知識共有なので採用)
    expect(result.map((c) => c.candidateId)).toEqual([1, 3, 4]);
  });

  it("多様性優先で件数が足りない場合、スキップ分を新しい順に埋め直す", () => {
    const candidates = [
      makeCandidate(1, "2026-07-05", ["問題解決"]),
      makeCandidate(2, "2026-07-04", ["問題解決"]),
      makeCandidate(3, "2026-07-03", ["問題解決"]),
    ];
    // 全て同カテゴリなので、間引きだけだと1件しか残らないが、
    // maxCount=3が指定されている以上、埋め直しで3件とも返すべき
    const result = selectCandidatesForOneOnOne(candidates, 3);
    expect(result).toHaveLength(3);
    expect(result.map((c) => c.candidateId)).toEqual([1, 2, 3]);
  });

  it("候補がmaxCountより少ない場合は全件返す", () => {
    const candidates = [makeCandidate(1, "2026-07-05", ["問題解決"])];
    const result = selectCandidatesForOneOnOne(candidates, 5);
    expect(result).toHaveLength(1);
  });

  it("候補が0件なら空配列を返す", () => {
    expect(selectCandidatesForOneOnOne([], 5)).toEqual([]);
  });

  it("重要度・信頼度による並び替えを一切行わない（日付以外のソートキーを持たないことの確認）", () => {
    // このテストは実装が将来「信頼度順」等を混入させていないかを検知するための回帰テスト
    const candidates = [
      makeCandidate(1, "2026-07-01", ["A"]),
      makeCandidate(2, "2026-07-10", ["B"]),
      makeCandidate(3, "2026-07-05", ["C"]),
    ];
    const result = selectCandidatesForOneOnOne(candidates, 3);
    const dates = result.map((c) => c.messageDate);
    const sortedDatesDesc = [...dates].sort((a, b) => (a < b ? 1 : -1));
    expect(dates).toEqual(sortedDatesDesc);
  });

  it("最終的な返り値は常に新しい順（埋め直し後も順序が保たれる）", () => {
    const candidates = [
      makeCandidate(1, "2026-07-05", ["A"]),
      makeCandidate(2, "2026-07-04", ["A"]),
      makeCandidate(3, "2026-07-01", ["B"]),
    ];
    const result = selectCandidatesForOneOnOne(candidates, 3);
    for (let i = 1; i < result.length; i++) {
      expect(new Date(result[i - 1]!.messageDate).getTime()).toBeGreaterThanOrEqual(
        new Date(result[i]!.messageDate).getTime(),
      );
    }
  });
});
