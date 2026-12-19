/**
 * 「論理削除済みの候補をAPIから復活させられない」ことの静的検査。
 *
 * 【なぜ静的検査が必要か】 web-nicecatch-dev へ
 * `GRANT UPDATE ON T_CANDIDATE (deleted_at, deleted_reason, self_use_flag)` を付与した。
 * 列単位のUPDATE権限なので、**DB側の権限だけでは「deleted_atをNULLへ戻す」操作を
 * 防げない**。防いでいるのはアプリケーション側であり、その前提は次の2点である。
 *   (1) deleted_at を書くのは requestDeletionBySelf だけで、そのWHEREに
 *       `deleted_at IS NULL` が含まれている（既に論理削除済みの行は更新できない）
 *   (2) deleted_at に null を代入するコードがWeb側に存在しない
 * (1)は selfCandidateDeleteRequest.test.ts が振る舞いとして検証する。
 * (2)はコードを足したときに静かに壊れうるため、ここでソースを走査して固定する。
 *
 * 【このテストが落ちたときの意味】「Webから論理削除を取り消せる経路が生まれた」ので、
 * FR-604「取り消しはできない」とJOB-08の保持期間の前提が崩れている。
 * テストを緩めるのではなく、そのコードを消すか、設計から見直すこと。
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const WEB_ROOT = join(__dirname, "..");
const SCAN_DIRS = ["app", "lib"];

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/** 行コメント・ブロックコメントを除去する（コメント内の説明文を検出しないため） */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}

/**
 * 代入ではなく型注釈として現れる名前。lib/db.tsのWebDatabase（テーブルの列型宣言）が
 * `deleted_reason: string | null` のように書かれているため、これらは検出対象外とする。
 */
const TYPE_ANNOTATION_NAMES = new Set([
  "string",
  "number",
  "boolean",
  "Date",
  "null",
  "undefined",
  "unknown",
  "any",
]);

const files = SCAN_DIRS.flatMap((d) => collectSourceFiles(join(WEB_ROOT, d)));

describe("論理削除の復活防止（FR-604）", () => {
  it("走査対象のソースが取得できている（テスト自体が空振りしていないことの確認）", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("deleted_at / deletedAt に null・undefined を代入するコードが存在しない", () => {
    // Kyselyの .set({ deleted_at: null }) や、レコードへの record.deletedAt = undefined を検出する。
    const patterns = [
      /deleted_at\s*:\s*null/,
      /deleted_at\s*:\s*undefined/,
      /deletedAt\s*:\s*null/,
      /deletedAt\s*:\s*undefined/,
      /\.deletedAt\s*=\s*null/,
      /\.deletedAt\s*=\s*undefined/,
    ];
    const offenders: string[] = [];
    for (const file of files) {
      const body = stripComments(readFileSync(file, "utf-8"));
      for (const re of patterns) {
        if (re.test(body)) {
          offenders.push(`${relative(WEB_ROOT, file)} :: ${re}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("deleted_at を更新するのは requestDeletionBySelf だけ（他に .set で触る箇所がない）", () => {
    // Kyselyのupdate経路は .set({...}) を通る。deleted_at を含む .set があるファイルを集め、
    // 許可された1ファイル以外に無いことを確認する。
    const allowed = new Set(["lib/kyselyCandidateRepository.ts"]);
    const offenders: string[] = [];
    for (const file of files) {
      const body = stripComments(readFileSync(file, "utf-8"));
      // 改行を空白へ置き換えてから検査する（sフラグはこのtsconfigのtargetで使えない）。
      if (/\.set\(\s*\{[^}]*deleted_at/.test(body.replace(/\n/g, " "))) {
        const rel = relative(WEB_ROOT, file).replace(/\\/g, "/");
        if (!allowed.has(rel)) offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("requestDeletionBySelf のWHEREに deleted_at IS NULL 相当の条件が含まれている", () => {
    const body = readFileSync(join(WEB_ROOT, "lib/kyselyCandidateRepository.ts"), "utf-8");
    const method = body.slice(body.indexOf("async requestDeletionBySelf"));
    const end = method.indexOf("\n  }");
    const impl = method.slice(0, end);

    // 4条件すべてがWHEREに含まれていること（1つでも欠けると権限だけで不正操作が通る）。
    expect(impl).toContain('.where("connection_id", "=", connectionId)');
    expect(impl).toContain('.where("candidate_id", "=", candidateId)');
    expect(impl).toContain('.where("actor_user_id", "=", selfUserId)');
    expect(impl).toContain('.where("deleted_at", "is", null)');
    // deleted_reason はサーバー側で固定していること。
    expect(impl).toContain('deleted_reason: "self_request"');
  });

  it("deleted_reason に self_request / terminated_user 以外を書くコードがWeb側に存在しない", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const body = stripComments(readFileSync(file, "utf-8"));
      for (const m of body.matchAll(
        /deleted_reason\s*:\s*("([^"]*)"|'([^']*)'|[A-Za-z_$][\w$]*)/g,
      )) {
        const literal = m[2] ?? m[3];
        if (literal === undefined) {
          // リテラルでない場合。TypeScriptの型注釈（lib/db.tsの
          // `deleted_reason: string | null` のようなテーブル型宣言）はここに一致するが、
          // 代入ではないため除外する。それ以外（変数・関数呼び出し等）は、
          // クライアント由来の値が流れ込む余地があるため検出する。
          if (!TYPE_ANNOTATION_NAMES.has(m[1]!)) {
            offenders.push(`${relative(WEB_ROOT, file)} :: 変数代入 ${m[1]}`);
          }
        } else if (literal !== "self_request" && literal !== "terminated_user") {
          offenders.push(`${relative(WEB_ROOT, file)} :: ${literal}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
