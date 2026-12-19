/**
 * 個人情報のマスキング（FR-204）。
 * 対応：要件定義書 FR-204、基本設計書 4.2節（JOB-02仕様）
 *
 * 【sharedパッケージに配置している理由】このロジックはTeamsメッセージにも候補データにも
 * 依存しない汎用のテキスト処理であり、poc（ログ出力時のマスキング）やweb（画面表示前の
 * 安全確認）からも同様の処理が必要になりうるため。
 *
 * 【設計方針：誤検出と見逃しのバランス】
 * マスキングは「漏らさない」ことが最優先だが、業務文脈を壊すほど誤検出すると
 * AI分析の入力そのものが劣化し、要約の質が下がる。実際、桁数だけで社員番号を
 * 判定する方式では、IT現場で頻出する以下がすべて誤マスキングされることを確認した：
 *   「12345件を処理」「PR #12345」「エラーコード 500123」「INC0012345」「1234567円」
 *
 * そのため社員番号は「桁数だけ」では判定せず、社員番号であることを示す
 * ラベル（社員番号：/社員ID：等）とセットで現れる場合のみマスキングする。
 * ラベルなしの裸の数字列は、業務上の数値との区別が原理的に不可能なため対象外とする。
 *
 * 【この方針の限界と対策】ラベルなしで社員番号だけが書かれるケースは見逃す。
 * ただし、そもそも社員番号が単体で書かれても文脈がなければ個人を特定しにくく、
 * かつ本ツールはメッセージ全文ではなくAIが選んだ最小限の抜粋（evidenceText）しか
 * 保持しない（基本設計書11節）。PoC-07で実際の社員番号フォーマットと
 * 記載パターンを確認し、必要なら EMPLOYEE_ID_PATTERNS に追加すること。
 */

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/**
 * 日本の電話番号。誤検出を避けるため、以下の条件を課している：
 *   - 0から始まる（日本の電話番号の必須条件）
 *   - ハイフンまたは括弧で区切られている、または11桁の携帯番号形式
 * 「INC0012345」のように英字直後に続く数字列を拾わないよう、
 * 前後が英数字でないこと（単語境界）も条件に含める。
 */
const PHONE_PATTERNS: readonly RegExp[] = [
  // ハイフン区切り（03-1234-5678 / 090-1234-5678）
  /(?<![0-9A-Za-z])0\d{1,4}-\d{1,4}-\d{3,4}(?![0-9A-Za-z])/g,
  // 携帯番号のハイフンなし11桁（09012345678）
  /(?<![0-9A-Za-z])0[789]0\d{8}(?![0-9A-Za-z])/g,
  // 市外局番括弧形式（03(1234)5678）
  /(?<![0-9A-Za-z])0\d{1,4}\(\d{1,4}\)\d{3,4}(?![0-9A-Za-z])/g,
];

/**
 * 社員番号。ラベルとセットで現れる場合のみマスキングする（上記「設計方針」参照）。
 * ラベルの表記ゆれ（全角コロン、スペース有無、「番号」の省略）に対応する。
 */
const EMPLOYEE_ID_PATTERNS: readonly RegExp[] = [
  /(社員番号|社員ID|従業員番号|従業員ID|職員番号)\s*[:：]?\s*[A-Za-z]{0,4}[-]?\d{3,10}/g,
];

export interface MaskingResult {
  maskedText: string;
  maskedCount: number;
}

/**
 * メールアドレス・電話番号・社員番号をマスキングする。
 * AI分析（JOB-03）へ渡す前に、必ずこの関数を通すこと。
 */
export function maskPersonalInfo(text: string): MaskingResult {
  let maskedCount = 0;
  let result = text;

  result = result.replace(EMAIL_PATTERN, () => {
    maskedCount += 1;
    return "[メールアドレス]";
  });

  for (const pattern of PHONE_PATTERNS) {
    result = result.replace(pattern, () => {
      maskedCount += 1;
      return "[電話番号]";
    });
  }

  for (const pattern of EMPLOYEE_ID_PATTERNS) {
    // ラベル部分は残し、番号部分のみを置換する（何がマスクされたか分かるようにするため）
    result = result.replace(pattern, (match) => {
      maskedCount += 1;
      const label =
        match.match(/^(社員番号|社員ID|従業員番号|従業員ID|職員番号)/)?.[0] ?? "社員番号";
      return `${label}[マスク]`;
    });
  }

  return { maskedText: result, maskedCount };
}
