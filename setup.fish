#!/usr/bin/env fish

# Local development only. Run this script; do not source it.
if contains -- --help $argv; or contains -- -h $argv
    echo '用法：fish setup.fish'
    echo '安装依赖、启动本地 PostgreSQL、迁移数据库、按需创建管理员，并启动开发服务器。'
    echo '需要 Node.js 24；可用 NODE24_BIN 指定其 bin 目录。'
    exit 0
end
if test (count $argv) -ne 0
    echo '用法：fish setup.fish' >&2
    exit 2
end

cd -- (path dirname (status filename)); or exit 1

if set -q NODE24_BIN[1]
    set -lx PATH "$NODE24_BIN" $PATH
end
if not string match -qr '^v24\.' -- (node --version 2>/dev/null)
    echo '需要 Node.js 24 LTS。请切换版本，或设置 NODE24_BIN 后重试。' >&2
    exit 1
end

# Read only the development defaults; never use an inherited production URL.
set -lx DATABASE_URL (string replace -r '^DATABASE_URL=' '' -- (string match -r '^DATABASE_URL=.+$' < .env.example))
set -lx APP_BASE_URL (string replace -r '^APP_BASE_URL=' '' -- (string match -r '^APP_BASE_URL=.+$' < .env.example))
if test -z "$DATABASE_URL"; or test -z "$APP_BASE_URL"
    echo '无法读取 .env.example 中的本地配置。' >&2
    exit 1
end

npm ci; or exit 1
docker compose -f compose.dev.yaml up -d postgres; or exit 1

set -l ready 0
for attempt in (seq 30)
    if docker compose -f compose.dev.yaml exec -T postgres pg_isready -h 127.0.0.1 -U kanban_dev -d kanban_dev >/dev/null 2>&1
        set ready 1
        break
    end
    sleep 1
end
if test $ready -ne 1
    echo '本地 PostgreSQL 未在 30 秒内就绪。' >&2
    exit 1
end

npm run db:migrate; or exit 1
set -l has_accounts (docker compose -f compose.dev.yaml exec -T postgres psql -X -qAt -v ON_ERROR_STOP=1 -U kanban_dev -d kanban_dev -c 'SELECT EXISTS (SELECT 1 FROM accounts);'); or exit 1
if test "$has_accounts" = f
    if not isatty stdin
        echo '首次初始化需要在交互终端输入管理员密码。' >&2
        exit 1
    end
    set -l password
    read -s -P '管理员密码（至少 12 个字符）: ' password; or exit 1
    printf '\n'
    printf '%s\n' "$password" | npm run admin:bootstrap -- admin '本地管理员'
    set -l bootstrap_status $pipestatus[2]
    set -e password
    test $bootstrap_status -eq 0; or exit $bootstrap_status
end

printf '打开 %s/login 登录。\n' "$APP_BASE_URL"
exec npm run dev -- --hostname 127.0.0.1
