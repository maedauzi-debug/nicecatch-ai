/**
 * 候補コメントRepositoryのfactory（Connection境界付き）。
 *
 * 【なぜ独立したfactoryか】コメントは本人（FR-603）・管理者（FR-403）の両方が書き込む。
 * 既存のmanagerRepositories.ts・新設のselfRepositories.tsのどちらかに寄せると、
 * もう一方が「相手側のRepository束」を受け取る形になるため、両方から使える単独の
 * factoryとして分ける。既存のManagerRepositoriesの構成は変更しない
 * （既存テストのモックが参照している形をそのまま保つため）。
 *
 * 業務DBの接続先が未設定の環境（ローカル開発等）ではundefinedを返す。
 */
import { getWebDb } from "./db";
import {
  KyselyCandidateCommentRepository,
  type ConnectionScopedCandidateCommentRepository,
} from "./kyselyCandidateCommentRepository";

export function getCandidateCommentRepository():
  ConnectionScopedCandidateCommentRepository | undefined {
  const db = getWebDb();
  if (!db) return undefined;
  return new KyselyCandidateCommentRepository(db);
}
