/**
 * manager向けAPI（B-6）が使うRepository（Connection境界付き）。
 *
 * どのメソッドもconnectionIdを必須とし、SQLの検索・更新条件に `connection_id` を付ける。
 * connectionIdは、呼び出し側がサーバー側で解決したConnectionコンテキスト
 * （lib/connectionContext.ts）の値だけを渡すこと。
 * 業務DBの接続先が未設定の環境（ローカル開発等）ではundefinedを返す。
 */
import type { ConnectionScopedCandidateRepository } from "@nicecatch/functions/repositories/candidateRepository";
import { getWebDb } from "./db";
import { KyselyCandidateRepository } from "./kyselyCandidateRepository";
import {
  KyselyOrgRelationRepository,
  type ConnectionScopedOrgRelationRepository,
} from "./kyselyOrgRelationRepository";
import {
  KyselyOneOnOneScheduleRepository,
  type ConnectionScopedOneOnOneScheduleRepository,
} from "./kyselyOneOnOneScheduleRepository";

export interface ManagerRepositories {
  candidateRepository: ConnectionScopedCandidateRepository;
  orgRelationRepository: ConnectionScopedOrgRelationRepository;
  /** 1on1予定。インメモリのプレースホルダーを置き換えたSQL実装 */
  scheduleRepository: ConnectionScopedOneOnOneScheduleRepository;
}

export function getManagerRepositories(): ManagerRepositories | undefined {
  const db = getWebDb();
  if (!db) return undefined;
  return {
    candidateRepository: new KyselyCandidateRepository(db),
    orgRelationRepository: new KyselyOrgRelationRepository(db),
    scheduleRepository: new KyselyOneOnOneScheduleRepository(db),
  };
}
