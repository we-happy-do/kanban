#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo '用法：bash scripts/verify.sh [--skip-build]'
  echo '启动测试数据库并依次执行静态检查、生产构建、集成测试与端到端测试。'
  echo '选项：'
  echo '  --skip-build  跳过生产构建步骤，并以默认测试服务模式运行集成与端到端测试'
  echo '  -h, --help    显示此帮助信息'
  echo '需要 Node.js 24；可用 NODE24_BIN 指定其 bin 目录（也会自动探测 fnm）。'
}

skip_build=0
for arg in "$@"; do
  case "$arg" in
    --help|-h)
      usage
      exit 0
      ;;
    --skip-build)
      skip_build=1
      ;;
    *)
      usage >&2
      exit 2
      ;;
  esac
done

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
repo_root=$(pwd -P)

node_version() {
  node --version 2>/dev/null || true
}

if [[ -n "${NODE24_BIN:-}" ]]; then
  export PATH="${NODE24_BIN}:${PATH}"
elif [[ ! "$(node_version)" =~ ^v24\. ]]; then
  if command -v fnm >/dev/null 2>&1; then
    fnm_v24=$(fnm ls 2>/dev/null | grep -oE 'v24\.[0-9]+\.[0-9]+' | tail -n 1 || true)
    if [[ -n "$fnm_v24" ]]; then
      fnm_node=$(fnm exec --using="$fnm_v24" which node 2>/dev/null || true)
      if [[ -n "$fnm_node" ]]; then
        export PATH="$(dirname -- "$fnm_node"):${PATH}"
      fi
    fi
  fi
fi

if [[ ! "$(node_version)" =~ ^v24\. ]]; then
  echo '需要 Node.js 24 LTS。请先运行 fnm use 24（或设置 NODE24_BIN）后重试。' >&2
  exit 1
fi

if [[ -e .next/dev/lock ]]; then
  dev_lock_active=0
  if command -v fuser >/dev/null 2>&1 && fuser .next/dev/lock >/dev/null 2>&1; then
    dev_lock_active=1
  elif command -v lsof >/dev/null 2>&1 && lsof .next/dev/lock >/dev/null 2>&1; then
    dev_lock_active=1
  elif command -v pgrep >/dev/null 2>&1; then
    while IFS= read -r pid; do
      [[ -n "$pid" && "$pid" != "$$" ]] || continue
      proc_cwd=""
      if [[ -L "/proc/${pid}/cwd" ]]; then
        proc_cwd=$(readlink -f "/proc/${pid}/cwd" 2>/dev/null || true)
      fi
      proc_cmd=""
      if [[ -r "/proc/${pid}/cmdline" ]]; then
        proc_cmd=$(tr '\0' ' ' < "/proc/${pid}/cmdline" 2>/dev/null || true)
      fi
      if [[ "$proc_cwd" == "$repo_root" || "$proc_cwd" == "$repo_root/"* || "$proc_cmd" == *"$repo_root"* ]]; then
        dev_lock_active=1
        break
      fi
    done < <(pgrep -f "next dev" 2>/dev/null || true)
  fi

  if [[ "$dev_lock_active" -eq 1 ]]; then
    echo '检测到本地 next dev 正在运行并占用 .next/dev/lock，请先停止 npm run dev 后再执行 npm run verify。' >&2
    exit 1
  fi
fi

if [[ ! -f ./.env.example ]]; then
  echo '未找到 .env.example，无法加载本地测试环境变量。' >&2
  exit 1
fi

set -a
source ./.env.example
set +a

if [[ "$skip_build" -eq 0 ]]; then
  echo '==> [1/4] 静态检查与单元测试 (npm run check)'
  npm run check

  echo '==> [2/4] 生产构建 (npm run build)'
  npm run build
else
  echo '==> [1/3] 静态检查与单元测试 (npm run check)'
  npm run check
fi

TEAM_KANBAN_TEST_LOCK_LABEL="npm run verify" bash scripts/with-test-lock.sh bash -euo pipefail -c '
  skip_build="$1"

  echo "==> 准备测试数据库 (postgres-test)"
  docker compose -f compose.dev.yaml up -d --wait --wait-timeout 60 postgres-test

  if [[ "$skip_build" -eq 0 ]]; then
    echo "==> [3/4] 集成测试 (TEST_WEB_MODE=prod npm run test:integration)"
    TEST_WEB_MODE=prod npm run test:integration

    echo "==> [4/4] 端到端测试 (TEST_WEB_MODE=prod npm run test:e2e)"
    TEST_WEB_MODE=prod npm run test:e2e
  else
    echo "==> [2/3] 集成测试 (npm run test:integration)"
    npm run test:integration

    echo "==> [3/3] 端到端测试 (npm run test:e2e)"
    npm run test:e2e
  fi
' _ "$skip_build"

if [[ "$skip_build" -eq 0 ]]; then
  # Record the verified working-tree Git tree SHA so .husky/pre-push can verify
  # high-risk pushes passed full prod verification without re-running it.
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    stamp_file=$(git rev-parse --git-path verify-pass-tree)
    tmp_idx=$(mktemp)
    trap 'rm -f "$tmp_idx"' EXIT
    cp "$(git rev-parse --git-path index)" "$tmp_idx"
    GIT_INDEX_FILE="$tmp_idx" git add -A
    verified_tree=$(GIT_INDEX_FILE="$tmp_idx" git write-tree)
    rm -f "$tmp_idx"
    trap - EXIT
    printf '%s\n' "$verified_tree" > "$stamp_file"
  fi
fi

echo '==> 全量验证通过'
