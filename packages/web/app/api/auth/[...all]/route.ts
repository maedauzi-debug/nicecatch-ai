/**
 * Better Auth用のcatch-allルートハンドラ。サインイン・コールバック・サインアウト等、
 * Better Auth自身が必要とする全エンドポイントをここに集約する（公式インストール手順の通り）。
 */
import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";

export const { GET, POST } = toNextJsHandler(auth);
