#!/usr/bin/env fish

# Local development only. Run this script; do not source it.
set -l reset_password 0
set -l has_cli_port 0
set -l cli_port ""
set -l has_cli_hostname 0
set -l cli_hostname ""

set -l i 1
set -l argc (count $argv)
while test $i -le $argc
    set -l arg $argv[$i]
    switch $arg
        case --help -h
            echo '用法：fish setup.fish [--reset-password] [--port <port>] [--hostname <host>]'
            echo '安装依赖、启动本地 PostgreSQL、迁移数据库、通过 @clack/prompts TUI 配置或重置管理员密码，并启动开发服务器。'
            echo '选项：'
            echo '  --reset-password       强制打开 TUI 重置本地管理员 (admin) 密码'
            echo '  -p, --port <port>      指定开发服务器监听端口（覆盖 config.json）'
            echo '  -H, --hostname <host>  指定开发服务器监听主机（覆盖 config.json）'
            echo '  -h, --help             显示此帮助信息'
            echo '需要 Node.js 24；可用 NODE24_BIN 指定其 bin 目录（也会自动探测 fnm）。'
            exit 0
        case --reset-password
            set reset_password 1
        case --port -p
            set i (math $i + 1)
            if test $i -gt $argc; or test -z "$argv[$i]"
                echo "选项 $arg 需要指定端口值。" >&2
                exit 2
            end
            set cli_port "$argv[$i]"
            set has_cli_port 1
        case --port=\* -p=\*
            set -l parts (string split -m 1 '=' -- "$arg")
            set cli_port "$parts[2]"
            if test -z "$cli_port"
                echo "选项 $parts[1] 不能为空。" >&2
                exit 2
            end
            set has_cli_port 1
        case --hostname -H
            set i (math $i + 1)
            if test $i -gt $argc; or test -z "$argv[$i]"
                echo "选项 $arg 需要指定主机名。" >&2
                exit 2
            end
            set cli_hostname "$argv[$i]"
            set has_cli_hostname 1
        case --hostname=\* -H=\*
            set -l parts (string split -m 1 '=' -- "$arg")
            set cli_hostname "$parts[2]"
            if test -z "$cli_hostname"
                echo "选项 $parts[1] 不能为空。" >&2
                exit 2
            end
            set has_cli_hostname 1
        case '*'
            echo '用法：fish setup.fish [--reset-password] [--port <port>] [--hostname <host>]' >&2
            exit 2
    end
    set i (math $i + 1)
end

cd -- (path dirname (status filename)); or exit 1

if set -q NODE24_BIN[1]
    set -lx PATH "$NODE24_BIN" $PATH
else if not string match -qr '^v24\.' -- (node --version 2>/dev/null)
    if command -q fnm
        set -l fnm_v24 (fnm ls 2>/dev/null | string match -r 'v24\.[0-9]+\.[0-9]+' | tail -n 1)
        if test -n "$fnm_v24"
            set -l fnm_node (fnm exec --using="$fnm_v24" which node 2>/dev/null)
            if test -n "$fnm_node"
                set -lx PATH (path dirname "$fnm_node") $PATH
            end
        end
    end
end
if not string match -qr '^v24\.' -- (node --version 2>/dev/null)
    echo '需要 Node.js 24 LTS。请切换版本，或设置 NODE24_BIN 后重试。' >&2
    exit 1
end

# Read only the development database URL; never use an inherited production URL.
set -lx DATABASE_URL (string replace -r '^DATABASE_URL=' '' -- (string match -r '^DATABASE_URL=.+$' < .env.example))
if test -z "$DATABASE_URL"
    echo '无法读取 .env.example 中的 DATABASE_URL。' >&2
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
    npm run admin:tui -- --mode init; or exit $status
else if test $reset_password -eq 1
    npm run admin:tui -- --mode reset; or exit $status
else if isatty stdin
    npm run admin:tui -- --mode prompt; or exit $status
end

set -l dev_args
if test $has_cli_hostname -eq 1
    set -a dev_args --hostname "$cli_hostname"
end
if test $has_cli_port -eq 1
    set -a dev_args --port "$cli_port"
end

if test (count $dev_args) -gt 0
    exec npm run dev -- $dev_args
else
    exec npm run dev
end
