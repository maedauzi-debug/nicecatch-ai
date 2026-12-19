/**
 * ゲストユーザーの除外（FR-107）。
 * 対応：要件定義書 FR-107、基本設計書 4.1節（COL-04：ユーザー情報同期）
 *
 * 「行動をした側（actor）・感謝をした側（counterpart）のいずれとしても候補化の対象から
 * 除外する」という要件どおり、actorがゲスト、またはcounterpartsのうち1人でもゲストが
 * 含まれる場合は、その候補全体を除外する（一部のcounterpartだけを取り除いて残す、という
 * 部分的な除外はしない。誰が見てもよい情報かどうかが曖昧になるため）。
 *
 * 【スコープの境界】ここでは「ユーザーID→ゲストか否か」の判定を、呼び出し側が
 * 用意したGuestUserCheckerに委ねる。Entra IDからゲストアカウントを同期する処理
 * （JOB-00：ユーザー情報同期、基本設計書4.1節COL-04）は実装済み（M_USER.is_guestへ
 * 同期される）。JOB-01がuserRepository.findGuestUserIds()経由でこれを参照し、
 * GuestUserCheckerを構築する。
 */
import type { CandidateSeed } from "./candidateExtraction";

export interface GuestUserChecker {
  isGuest(userId: string): boolean;
}

/** M_USERのis_guestフラグ相当のデータ（ゲストユーザーIDの集合）から検証器を作る */
export function createGuestUserChecker(guestUserIds: readonly string[]): GuestUserChecker {
  const guestSet = new Set(guestUserIds);
  return {
    isGuest(userId: string): boolean {
      return guestSet.has(userId);
    },
  };
}

/**
 * ゲストが関与する候補の種を除外する。
 * actorがゲスト、またはcounterpartUserIdsのうち1人でもゲストが含まれる場合、
 * その候補全体（種）をリストから取り除く。
 */
export function filterOutGuestInvolvement(
  seeds: readonly CandidateSeed[],
  guestChecker: GuestUserChecker,
): CandidateSeed[] {
  return seeds.filter((seed) => {
    if (guestChecker.isGuest(seed.actorUserId)) return false;
    if (seed.counterpartUserIds.some((userId) => guestChecker.isGuest(userId))) return false;
    return true;
  });
}
