#!/usr/bin/env bash
set -euo pipefail

# Local development only. Run this script; do not source it.
reset_password=0
for arg in "$@"; do
  case "$arg" in
    --help|-h)
      echo '用法：bash setup.sh [--reset-password]'
      echo '安装依赖、启动本地 PostgreSQL、迁移数据库、通过 @clack/prompts TUI 配置或重置管理员密码，并启动开发服务器。'
      echo '选项：'
      echo '  --reset-password  强制打开 TUI 重置本地管理员 (admin) 密码'
      echo '需要 Node.js 24；可用 NODE24_BIN 指定其 bin 目录（也会自动探测 fnm）。'
      exit 0
      ;;
    --reset-password)
      reset_password=1
      ;;
    *)
      echo '用法：bash setup.sh [--reset-password]' >&2
      exit 2
      ;;
  esac
done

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

# Read only the development defaults; never use an inherited production URL.
DATABASE_URL=$(sed -n 's/^DATABASE_URL=//p' .env.example 2>/dev/null | head -n 1 || true)
APP_BASE_URL=$(sed -n 's/^APP_BASE_URL=//p' .env.example 2>/dev/null | head -n 1 || true)
if [[ -z "$DATABASE_URL" || -z "$APP_BASE_URL" ]]; then
  echo '无法读取 .env.example 中的本地配置。' >&2
  exit 1
fi
export DATABASE_URL APP_BASE_URL

npm ci
docker compose -f compose.dev.yaml up -d postgres

ready=0
for _ in $(seq 30); do
  if docker compose -f compose.dev.yaml exec -T postgres pg_isready -h 127.0.0.1 -U kanban_dev -d kanban_dev >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [[ "$ready" -ne 1 ]]; then
  echo '本地 PostgreSQL 未在 30 秒内就绪。' >&2
  exit 1
fi

npm run db:migrate
has_accounts=$(docker compose -f compose.dev.yaml exec -T postgres psql -X -qAt -v ON_ERROR_STOP=1 -U kanban_dev -d kanban_dev -c 'SELECT EXISTS (SELECT 1 FROM accounts);')
if [[ "$has_accounts" == 'f' ]]; then
  npm run admin:tui -- --mode init
elif [[ "$reset_password" -eq 1 ]]; then
  npm run admin:tui -- --mode reset
elif [[ -t 0 ]]; then
  npm run admin:tui -- --mode prompt
fi

printf '打开 %s/login 登录。\n' "$APP_BASE_URL"
exec npm run dev -- --hostname 127.0.0.1
