/**
 * 1on1予定Repository（Connection境界付き、Web用・Kysely実装）。Web Track B-7。
 *
 * 【Connection境界】登録・取得のどちらも connectionId を必須の引数とし、SQLの
 * INSERT値・WHERE条件に `connection_id` を必ず含める。connectionIdはサーバー側で解決した値
 * （lib/connectionContext.tsのConnectionコンテキスト）だけを渡すこと。
 *
 * 【functions側実装との関係】functions側にはAzureSqlOneOnOneScheduleRepository（mssqlの
 * ConnectionPool方式。JOB-06が使用）が既に存在するが、Web側の接続基盤はKyselyであり、
 * findManagersByScheduleDateは全Connectionを対象に読む設計（JOB-06向け）のため再利用しない。
 * functions側の実装・JOB-06の経路は変更しない。
 *
 * 【保存内容】managerUserId・scheduleDate・connectionIdのみ（既存004migrationの人間判断を維持）。
 * 同一管理者・同一日の複数登録を許可する（UNIQUE制約を追加しない。Q2=A確定）。
 */
import type { Kysely } from "kysely";
import type { WebDatabase } from "./db";

/** 1on1予定1件（APIレスポンスへそのまま渡せる形） */
export interface OneOnOneScheduleRecord {
  scheduleId: number;
  /** YYYY-MM-DD形式 */
  scheduleDate: string;
}

export interface ConnectionScopedOneOnOneScheduleRepository {
  /** 指定Connectionの管理者として1on1予定を登録する */
  insertSchedule(connectionId: string, managerUserId: string, scheduleDate: string): Promise<void>;
  /** 指定Connectionの、指定管理者自身が登録した1on1予定を返す */
  findSchedulesByManager(
    connectionId: string,
    managerUserId: string,
  ): Promise<OneOnOneScheduleRecord[]>;
}

export class KyselyOneOnOneScheduleRepository implements ConnectionScopedOneOnOneScheduleRepository {
  constructor(private readonly db: Kysely<WebDatabase>) {}

  async insertSchedule(
    connectionId: string,
    managerUserId: string,
    scheduleDate: string,
  ): Promise<void> {
    await this.db
      .insertInto("T_ONE_ON_ONE_SCHEDULE")
      .values({
        connection_id: connectionId,
        manager_user_id: managerUserId,
        // schedule_dateはDATE型。POSTが受け取るYYYY-MM-DDをUTCの0時として渡す
        // （日付部分だけが保存されるため、タイムゾーンによる日付のずれを避ける）。
        schedule_date: new Date(`${scheduleDate}T00:00:00.000Z`),
      })
      .execute();
  }

  async findSchedulesByManager(
    connectionId: string,
    managerUserId: string,
  ): Promise<OneOnOneScheduleRecord[]> {
    const rows = await this.db
      .selectFrom("T_ONE_ON_ONE_SCHEDULE")
      .select(["schedule_id", "schedule_date"])
      .where("connection_id", "=", connectionId)
      .where("manager_user_id", "=", managerUserId)
      // 予定日の昇順（同一日の複数登録を許可しているため、同日内の順序は不定）。
      .orderBy("schedule_date", "asc")
      .execute();
    return rows.map((row) => ({
      scheduleId: Number(row.schedule_id),
      // DATE型はUTCの0時として返るため、日付部分だけを取り出す（POSTの入力形式と同じ）。
      scheduleDate: row.schedule_date.toISOString().slice(0, 10),
    }));
  }
}
