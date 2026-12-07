#!/usr/bin/env bash
set -euo pipefail

# Local development and LAN launcher. Run this script; do not source it.
print_usage() {
  cat <<'EOF'
用法：
  bash setup.sh                              进入交互式 TUI 控制台
  bash setup.sh [子命令] [选项]              透传给统一 CLI（status|config|db|admin|server|deps|launch）
  bash setup.sh [--reset-password] [-p <port>] [-H <host>] [--mode dev|prod] [--config <path>]
                                             快捷启动（等价于 launch）
选项：
  -h, --help   显示此帮助信息
需要 Node.js 24；可用 NODE24_BIN 指定其 bin 目录（也会自动探测 fnm）。
EOF
}

is_cli_subcommand() {
  case "${1:-}" in
    status|config|db|admin|server|deps|launch) return 0 ;;
    *) return 1 ;;
  esac
}

if [[ $# -gt 0 ]] && ! is_cli_subcommand "$1"; then
  for arg in "$@"; do
    if [[ "$arg" == "-h" || "$arg" == "--help" ]]; then
      print_usage
      exit 0
    fi
  done
fi

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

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
  echo '需要 Node.js 24 LTS。请切换版本，或设置 NODE24_BIN 后重试。' >&2
  exit 1
fi

if [[ ! -x ./node_modules/.bin/tsx ]]; then
  npm ci
fi

if [[ $# -eq 0 ]]; then
  exec ./node_modules/.bin/tsx scripts/cli.ts
elif is_cli_subcommand "$1"; then
  exec ./node_modules/.bin/tsx scripts/cli.ts "$@"
else
  exec ./node_modules/.bin/tsx scripts/cli.ts launch "$@"
fi
