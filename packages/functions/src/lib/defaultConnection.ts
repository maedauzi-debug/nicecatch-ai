/**
 * 暫定のConnection ID。
 *
 * 【位置づけ】DBスキーマがconnection_id対応（T_BATCH_LOG等にconnection_id NOT NULL・
 * DEFAULTなし）へ変更されたことに伴い、JOBが書き込み・参照の際に渡すConnection IDを
 * 固定値として扱うための、最小限の暫定措置。A側のConnection（M_CONNECTIONの行）の
 * IDの値をそのまま使う。
 *
 * 【これは正式な設計ではない】Connectionをどう取得・管理するか（複数Connectionの
 * 順次処理、資格情報の保持方法など）は、方針に基づき別途確定する。その方式が
 * 確定した時点で、この定数の利用箇所は置き換える前提である。
 * 利用している箇所：A用のJOB-00・JOB-01・JOB-01検証用HTTP Trigger（batchLogRepositoryへの引数、ジョブ本体へ渡すconnectionId）。JOB-04は各候補自身のconnectionIdを使う。
 */
export const DEFAULT_CONNECTION_ID = "conn-aaaaaaaa";

/**
 * Bテナント用の暫定のConnection ID。
 *
 * 【B側の値】"conn-bbbbbbbb"はBテナントのConnection ID。M_CONNECTIONの行のconnection_idと同じ値である必要がある。
 * Bテナントの行のconnection_idを変更する場合は、この値も合わせて置き換える。
 * 同じ値でないまま実行すると、T_BATCH_LOG等のFK（M_CONNECTION参照）で失敗する。
 * DEFAULT_CONNECTION_IDと同様、Connectionの正式な取得・管理方式が確定するまでの
 * 最小限の暫定措置であり、B用Trigger（job00SyncMasterTimerTriggerB.ts、
 * job01DailyTimerTriggerB.ts、job01VerificationHttpTriggerB.ts）だけが利用する。
 */
export const CONNECTION_ID_B = "conn-bbbbbbbb";
