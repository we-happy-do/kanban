#!/usr/bin/env bash
set -euo pipefail

# Local development only. Run this script; do not source it.
print_usage() {
  echo '用法：bash setup.sh [--reset-password] [--port <port>] [--hostname <host>]'
}

reset_password=0
has_cli_port=0
cli_port=''
has_cli_hostname=0
cli_hostname=''

while [[ $# -gt 0 ]]; do
  case "$1" in
    --help|-h)
      print_usage
      echo '安装依赖、启动本地 PostgreSQL、迁移数据库、通过 @clack/prompts TUI 配置或重置管理员密码，并启动开发服务器。'
      echo '选项：'
      echo '  --reset-password     强制打开 TUI 重置本地管理员 (admin) 密码'
      echo '  -p, --port <port>    指定开发服务器监听端口（覆盖 config.json）'
      echo '  -H, --hostname <host>  指定开发服务器监听主机（覆盖 config.json）'
      echo '  -h, --help           显示此帮助信息'
      echo '需要 Node.js 24；可用 NODE24_BIN 指定其 bin 目录（也会自动探测 fnm）。'
      exit 0
      ;;
    --reset-password)
      reset_password=1
      shift
      ;;
    --port|-p)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "选项 $1 需要指定端口值。" >&2
        exit 2
      fi
      cli_port="$2"
      has_cli_port=1
      shift 2
      ;;
    --port=*|-p=*)
      cli_port="${1#*=}"
      if [[ -z "$cli_port" ]]; then
        echo "选项 ${1%%=*} 不能为空。" >&2
        exit 2
      fi
      has_cli_port=1
      shift
      ;;
    --hostname|-H)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "选项 $1 需要指定主机名。" >&2
        exit 2
      fi
      cli_hostname="$2"
      has_cli_hostname=1
      shift 2
      ;;
    --hostname=*|-H=*)
      cli_hostname="${1#*=}"
      if [[ -z "$cli_hostname" ]]; then
        echo "选项 ${1%%=*} 不能为空。" >&2
        exit 2
      fi
      has_cli_hostname=1
      shift
      ;;
    *)
      print_usage >&2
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

# Read only the development database URL; never use an inherited production URL.
DATABASE_URL=$(sed -n 's/^DATABASE_URL=//p' .env.example 2>/dev/null | head -n 1 || true)
if [[ -z "$DATABASE_URL" ]]; then
  echo '无法读取 .env.example 中的 DATABASE_URL。' >&2
  exit 1
fi
export DATABASE_URL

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

dev_args=()
if [[ "$has_cli_hostname" -eq 1 ]]; then
  dev_args+=(--hostname "$cli_hostname")
fi
if [[ "$has_cli_port" -eq 1 ]]; then
  dev_args+=(--port "$cli_port")
fi

if [[ ${#dev_args[@]} -gt 0 ]]; then
  exec npm run dev -- "${dev_args[@]}"
else
  exec npm run dev
fi
