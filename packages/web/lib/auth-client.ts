/**
 * Better Auth クライアント側ヘルパー。
 *
 * 【スコープ】調査で、authClient.signIn.social(...)相当のログイン開始処理が
 * コード上どこにも存在しないことが確認された。本ファイルは、Better Auth公式の
 * createAuthClient（better-auth/react、既存のbetter-auth依存関係に含まれる。
 * package.json変更なし）を使い、Microsoftログインを開始するための最小のクライアント
 * 設定だけを提供する。独自のOAuth処理・トークン処理は一切実装しない。
 *
 * baseURLは指定しない：Better Auth公式仕様により、baseURL未指定時はブラウザの
 * 現在のオリジンが使われるため、ローカル開発・Azure本番のどちらでも、ハードコード
 * なしに正しいオリジンへリクエストされる。
 */
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient();
