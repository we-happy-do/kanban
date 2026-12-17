#!/usr/bin/env bash
set -euo pipefail

if [[ $# -eq 0 ]]; then
  echo '用法：bash scripts/with-test-lock.sh <command> [args...]' >&2
  exit 2
fi

if [[ "${TEAM_KANBAN_TEST_LOCK_HELD:-0}" == "1" ]]; then
  exec "$@"
fi

if ! command -v flock >/dev/null 2>&1; then
  echo '[with-test-lock] 警告：未找到 flock 命令，将跳过跨 worktree 测试队列锁直接执行。' >&2
  exec "$@"
fi

resolve_lock_file() {
  if [[ -n "${TEAM_KANBAN_TEST_LOCK_FILE:-}" ]]; then
    printf '%s\n' "$TEAM_KANBAN_TEST_LOCK_FILE"
    return
  fi

  local common_dir=""
  if command -v git >/dev/null 2>&1; then
    common_dir=$(git rev-parse --git-common-dir 2>/dev/null || true)
  fi

  if [[ -n "$common_dir" && -d "$common_dir" ]]; then
    local abs_common_dir
    abs_common_dir=$(cd -- "$common_dir" && pwd -P)
    printf '%s/test-runtime.lock\n' "$abs_common_dir"
    return
  fi

  printf '/tmp/team-kanban-test-runtime.lock\n'
}

format_cmd_label() {
  local raw="${TEAM_KANBAN_TEST_LOCK_LABEL:-$*}"
  local one_line
  one_line=$(printf '%s' "$raw" | tr '\r\n\t' '   ' | sed -E 's/[[:space:]]+/ /g; s/^ //; s/ $//')
  if [[ ${#one_line} -gt 120 ]]; then
    printf '%s...' "${one_line:0:117}"
  else
    printf '%s' "$one_line"
  fi
}

lock_file=$(resolve_lock_file)
mkdir -p -- "$(dirname -- "$lock_file")"
holder_file="${lock_file}.holder"
holder_tmp="${holder_file}.$$"

exec {lock_fd}>>"$lock_file"

if ! flock -n "$lock_fd"; then
  holder_info=""
  if [[ -r "$holder_file" ]]; then
    holder_info=$(cat "$holder_file" 2>/dev/null || true)
  fi
  if [[ -n "$holder_info" ]]; then
    echo "[with-test-lock] 正在等待跨 worktree 测试队列锁（当前占用：${holder_info}）..." >&2
  else
    echo "[with-test-lock] 正在等待跨 worktree 测试队列锁（${lock_file}）..." >&2
  fi
  flock "$lock_fd"
fi

worktree_path=$(pwd -P)
cmd_label=$(format_cmd_label "$@")
started_at=$(date -Iseconds 2>/dev/null || date)
holder_prefix="pid=$$ "

cleanup_holder() {
  rm -f -- "$holder_tmp"
  if [[ -r "$holder_file" ]]; then
    local current=""
    current=$(cat "$holder_file" 2>/dev/null || true)
    if [[ "$current" == "${holder_prefix}"* ]]; then
      rm -f -- "$holder_file"
    fi
  fi
}
trap cleanup_holder EXIT

printf '%sworktree=%s started=%s cmd=%s\n' "$holder_prefix" "$worktree_path" "$started_at" "$cmd_label" > "$holder_tmp"
mv -f -- "$holder_tmp" "$holder_file"

child_pid=""
received_signal=""

forward_signal() {
  local sig="$1"
  received_signal="$sig"
  if [[ -n "$child_pid" ]]; then
    kill -s "$sig" -- "-$child_pid" 2>/dev/null || kill -s "$sig" -- "$child_pid" 2>/dev/null || true
  fi
}

trap 'forward_signal INT' INT
trap 'forward_signal TERM' TERM

export TEAM_KANBAN_TEST_LOCK_HELD=1
set -m
(
  eval "exec ${lock_fd}>&-"
  exec "$@"
) &
child_pid=$!
set +m

status=0
while true; do
  if wait "$child_pid"; then
    status=0
    break
  else
    wait_code=$?
    if kill -0 "$child_pid" 2>/dev/null; then
      continue
    fi
    status="$wait_code"
    break
  fi
done

if [[ -n "$received_signal" || "$status" -eq 130 || "$status" -eq 143 ]]; then
  while kill -0 -- "-$child_pid" 2>/dev/null; do
    sleep 0.05
  done
fi

if [[ -n "$received_signal" && "$status" -eq 0 ]]; then
  if [[ "$received_signal" == "INT" ]]; then
    status=130
  elif [[ "$received_signal" == "TERM" ]]; then
    status=143
  fi
fi

exit "$status"
