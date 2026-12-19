/**
 * 本人向けAPIが使うRepository（Connection境界付き）。
 *
 * 【なぜmanagerRepositories.tsと分けるか】本人操作（FR-606の非表示・解除、FR-602の
 * 振り返りフラグ）は、管理者の配下メンバー判定（M_ORG_RELATION）を一切使わない。
 * managerRepositoriesにはorgRelationRepository・scheduleRepositoryが含まれており、
 * 本人APIがそれを受け取ると「管理者権限を流用しているように見える」構造になるため、
 * 本人APIが必要とするものだけを返す別のfactoryとして用意する。
 *
 * どのメソッドもconnectionIdを必須とし、SQLの検索・更新条件に `connection_id` を付ける。
 * connectionIdは、呼び出し側がサーバー側で解決したConnectionコンテキスト
 * （lib/connectionContext.ts）の値だけを渡すこと。
 * 業務DBの接続先が未設定の環境（ローカル開発等）ではundefinedを返す。
 */
import { getWebDb } from "./db";
import {
  KyselyCandidateRepository,
  type SelfScopedCandidateRepository,
} from "./kyselyCandidateRepository";

export interface SelfRepositories {
  candidateRepository: SelfScopedCandidateRepository;
}

export function getSelfRepositories(): SelfRepositories | undefined {
  const db = getWebDb();
  if (!db) return undefined;
  return { candidateRepository: new KyselyCandidateRepository(db) };
}
