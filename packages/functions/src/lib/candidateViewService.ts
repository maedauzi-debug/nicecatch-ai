/**
 * 候補の閲覧サービス（FR-402・FR-408の実行経路）。
 * 対応：要件定義書 FR-402, FR-408、基本設計書 10.2節
 *
 * 【なぜ必要か】visibilityFilter.ts は「配下メンバーのuserId一覧」を引数として受け取る
 * 純粋関数として実装されており、orgRelationRepository.ts は「配下メンバー一覧」を返す
 * リポジトリとして実装されているが、この2つを繋ぐ層がこれまで存在しなかった。
 * 画面・APIから呼ぶ際に毎回この結合を書くと、うっかり組織関係の解決を忘れて
 * 全候補を渡してしまう事故につながるため、専用のサービス関数として1箇所に閉じ込める。
 *
 * 【重要】管理者向けの候補取得は、必ずこの関数を経由すること。
 * repository.findAll() の結果を直接画面へ返す経路を作ってはならない。
 */
import { filterForManager, filterAndRedactForSelf } from "./visibilityFilter";
import type { CandidateRecord } from "../repositories/candidateRepository";
import type { OrgRelationRepository } from "../repositories/orgRelationRepository";

export interface ManagerViewParams {
  managerUserId: string;
  /** 基準日（YYYY-MM-DD）。異動を跨ぐ場合に「いつ時点の組織関係で判定するか」を決める */
  asOfDate: string;
  candidates: readonly CandidateRecord[];
  orgRelationRepository: OrgRelationRepository;
}

/**
 * 管理者が閲覧できる候補のみを返す。
 * 組織上下関係（FR-108）で配下と判定されたメンバーの候補のうち、
 * 本人確認中・本人が非表示にしたものを除外する（FR-402）。
 */
export async function getCandidatesForManager(
  params: ManagerViewParams,
): Promise<CandidateRecord[]> {
  const { managerUserId, asOfDate, candidates, orgRelationRepository } = params;

  const memberUserIds = await orgRelationRepository.findMemberUserIds(managerUserId, asOfDate);

  // 配下が0人の場合、filterForManagerは空配列を返す（管理者ロールを持っていても
  // 実際の配下がいなければ何も見えない、という当然の挙動）
  return filterForManager(candidates, memberUserIds);
}

/**
 * 本人が閲覧できる候補のみを返す（FR-408の秘匿処理を含む）。
 * 本人向けは組織関係に依存しないため、リポジトリを必要としない。
 * 対称性のためにここに置き、画面側が「本人向けはvisibilityFilterを直接、
 * 管理者向けはサービス経由」と使い分けずに済むようにしている。
 */
export function getCandidatesForSelf(
  candidates: readonly CandidateRecord[],
  selfUserId: string,
): CandidateRecord[] {
  return filterAndRedactForSelf(candidates, selfUserId);
}
