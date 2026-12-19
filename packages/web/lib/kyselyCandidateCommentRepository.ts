/**
 * 候補コメントRepository（Connection境界付き、Web用・Kysely実装）。
 *
 * 【対応要件】FR-603（本人はコメントを追記できる）・FR-403（管理者は候補ごとにコメントを
 * 追加できる）。どちらも優先度「必須」。T_CANDIDATE_COMMENTは既に存在し、author_typeで
 * 本人・管理者を区別する設計になっている（基本設計書6.2節）。DB変更は行っていない。
 *
 * 【Connection境界】すべての検索・登録に `connection_id = @connectionId` を付ける。
 * connectionIdは、呼び出し側がサーバー側で解決したConnectionコンテキスト
 * （lib/connectionContext.ts）の値だけを渡すこと。クライアントから渡された値は使わない。
 *
 * 【author_user_idについて】クライアントから受け取らない。本人コメントは
 * Connectionコンテキストのm_user_id、管理者コメントも同じく管理者本人のm_user_idを
 * Route側で渡す。FK_COMMENT_USER（connection_id, author_user_id → M_USER）があるため、
 * 同じConnectionのM_USERに実在しないユーザーIDでは登録できない。
 *
 * 【created_atを渡さない理由】T_CANDIDATE_COMMENT.created_atにはDEFAULT sysutcdatetime()が
 * 設定されている（2026-10-08 READ ONLYで確認）。アプリケーション側で時刻を生成すると
 * Web App・DBのクロック差が入り込むため、DB側の既定値に委ねる。
 */
import type { Kysely } from "kysely";
import type { CandidateComment } from "@nicecatch/shared";
import type { WebDatabase } from "./db";

/** コメント本文の上限。SQL側のT_CANDIDATE_COMMENT.comment_text NVARCHAR(1000)に一致させる */
export const COMMENT_TEXT_MAX_LENGTH = 1000;

/** IN句1回あたりの件数上限（kyselyCandidateRepository.tsと同じ値にそろえる） */
const IN_CLAUSE_BATCH_SIZE = 1000;

export interface ConnectionScopedCandidateCommentRepository {
  /** 指定候補群のコメントを、候補IDごとにまとめて返す（作成順） */
  findByCandidateIds(
    connectionId: string,
    candidateIds: readonly number[],
  ): Promise<Map<number, CandidateComment[]>>;
  /** コメントを1件登録する */
  insertComment(params: {
    connectionId: string;
    candidateId: number;
    authorType: CandidateComment["authorType"];
    authorUserId: string;
    commentText: string;
  }): Promise<void>;
}

export class KyselyCandidateCommentRepository implements ConnectionScopedCandidateCommentRepository {
  constructor(private readonly db: Kysely<WebDatabase>) {}

  async findByCandidateIds(
    connectionId: string,
    candidateIds: readonly number[],
  ): Promise<Map<number, CandidateComment[]>> {
    const result = new Map<number, CandidateComment[]>();
    const uniqueIds = [...new Set(candidateIds)];
    if (uniqueIds.length === 0) return result;

    for (let i = 0; i < uniqueIds.length; i += IN_CLAUSE_BATCH_SIZE) {
      const batch = uniqueIds.slice(i, i + IN_CLAUSE_BATCH_SIZE);
      const rows = await this.db
        .selectFrom("T_CANDIDATE_COMMENT")
        .select(["candidate_id", "author_type", "author_user_id", "comment_text", "created_at"])
        .where("connection_id", "=", connectionId)
        .where("candidate_id", "in", batch)
        .orderBy("comment_id", "asc")
        .execute();

      for (const row of rows) {
        // candidate_idはbigintのため、ドライバーが文字列で返す場合に備えて数値へ変換する
        // （kyselyCandidateRepository.tsと同じ方針）。
        const id = Number(row.candidate_id);
        const comment: CandidateComment = {
          authorType: row.author_type as CandidateComment["authorType"],
          authorAadObjectId: row.author_user_id,
          commentText: row.comment_text,
          createdAt: row.created_at.toISOString(),
        };
        const list = result.get(id);
        if (list) list.push(comment);
        else result.set(id, [comment]);
      }
    }
    return result;
  }

  async insertComment(params: {
    connectionId: string;
    candidateId: number;
    authorType: CandidateComment["authorType"];
    authorUserId: string;
    commentText: string;
  }): Promise<void> {
    await this.db
      .insertInto("T_CANDIDATE_COMMENT")
      .values({
        candidate_id: params.candidateId,
        connection_id: params.connectionId,
        author_type: params.authorType,
        author_user_id: params.authorUserId,
        comment_text: params.commentText,
      })
      .execute();
  }
}

/**
 * コメント本文の検証。空文字・空白のみは拒否し、上限超過も拒否する。
 *
 * 【XSSについて】このプロジェクトの既存方針どおり、保存時にHTMLエスケープ・サニタイズは
 * 行わない。表示側はReactのJSXテキスト補間（{c.commentText}）で出力しており、Reactが
 * 自動エスケープするため、保存値を加工すると二重エスケープになって本文が壊れる。
 * dangerouslySetInnerHTMLは本プロジェクトのどのコンポーネントでも使っていない。
 */
export function validateCommentText(value: unknown): { ok: true; text: string } | { ok: false } {
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  if (trimmed.length === 0) return { ok: false };
  if (trimmed.length > COMMENT_TEXT_MAX_LENGTH) return { ok: false };
  return { ok: true, text: trimmed };
}
