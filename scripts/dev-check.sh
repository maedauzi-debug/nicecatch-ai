#!/usr/bin/env bash
# scripts/dev-check.sh
#
# 開発中に使う高速チェック。この会話全体で繰り返し発生していた
# 「stale dist」エラー（sharedを再ビルドせずtypecheckして失敗する）を
# 1コマンドで防ぐ。lint・audit・クリーンルーム検証は含めない
# （lint・audit は npm run verify〔CI でも実行〕で行う。開発中は不要に重い）。
#
# 【トークン消費への配慮】
# ・sharedの再ビルドは、実際にsrcが変更されている場合のみ行う
#   （distより新しいファイルがあるかをタイムスタンプで判定）。
#   変更がなければスキップし、無駄な出力を出さない。
# ・各ステップの出力は成功時1行のみ。失敗時のみ詳細を表示する
#   （エージェントがログを毎回全文読む必要がないようにする）。
#
# 使い方：npm run dev-check [-- <workspace名>]
#   引数なし：全workspace
#   引数あり：例 npm run dev-check -- @nicecatch/functions
set -euo pipefail
cd "$(dirname "$0")/.."

TARGET="${1:-}"

need_shared_rebuild() {
  local dist="packages/shared/dist"
  [ ! -d "$dist" ] && return 0
  # src配下でdistより新しいファイルがあれば再ビルドが必要
  find packages/shared/src -newer "$dist" -name "*.ts" 2>/dev/null | grep -q . && return 0
  return 1
}

if need_shared_rebuild; then
  echo "[dev-check] shared に変更を検出。再ビルドします..."
  npm run build --workspace=@nicecatch/shared > /tmp/dev-check-shared-build.log 2>&1 \
    || { echo "[dev-check] shared のビルド失敗:"; cat /tmp/dev-check-shared-build.log; exit 1; }
  echo "[dev-check] shared ビルドOK"
else
  echo "[dev-check] shared は最新。ビルドをスキップ"
fi

run_step() {
  local label="$1"; shift
  local logfile
  logfile="$(mktemp)"
  if "$@" > "$logfile" 2>&1; then
    echo "[dev-check] ${label}: OK"
  else
    echo "[dev-check] ${label}: 失敗 ↓↓↓"
    cat "$logfile"
    rm -f "$logfile"
    exit 1
  fi
  rm -f "$logfile"
}

if [ -n "$TARGET" ]; then
  run_step "typecheck($TARGET)" npm run typecheck --workspace="$TARGET"
  run_step "test($TARGET)" npm run test --workspace="$TARGET"
else
  run_step "typecheck(全体)" npm run typecheck
  run_step "test(全体)" npm run test
fi

echo "[dev-check] 完了。lint/audit は npm run verify で行うこと。"
