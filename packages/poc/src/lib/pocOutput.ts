/**
 * PoCスクリプトの実行結果をJSONファイルとして保存する。
 *
 * 目的：PoC計画書 付録A「検証結果記録シート」への転記を、手作業のコンソール
 * 確認だけに頼らず、機械的に残せるようにするため。ファイルはpoc-output/に
 * 出力し、実データを扱う可能性を考慮して.gitignore対象にしている
 * （PoC計画書 5.3節：PoCデータは合成データのみだが、念のため既定で非公開）。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { logger } from "@nicecatch/shared";

const OUTPUT_DIR = join(process.cwd(), "poc-output");

export function writePocResult(pocId: string, result: unknown): void {
  try {
    mkdirSync(OUTPUT_DIR, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filePath = join(OUTPUT_DIR, `${pocId}_${timestamp}.json`);
    writeFileSync(filePath, JSON.stringify(result, null, 2), "utf-8");
    logger.info(`結果を保存しました: ${filePath}`);
  } catch (err) {
    // 保存に失敗してもPoC自体の実行結果（コンソール出力）は既に得られているため、
    // ここで例外を投げてPoCの成果を握りつぶさない。警告に留める。
    logger.warn("結果ファイルの保存に失敗しました（コンソール出力は参照可能）", {
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
