#!/usr/bin/env fish

# Local development and LAN launcher. Run this script; do not source it.
function print_usage
    echo '用法：'
    echo '  fish setup.fish                              进入交互式 TUI 控制台'
    echo '  fish setup.fish [子命令] [选项]              透传给统一 CLI（status|config|db|admin|server|deps|launch）'
    echo '  fish setup.fish [--reset-password] [-p <port>] [-H <host>] [--mode dev|prod] [--config <path>]'
    echo '                                               快捷启动（等价于 launch）'
    echo '选项：'
    echo '  -h, --help   显示此帮助信息'
    echo '需要 Node.js 24；可用 NODE24_BIN 指定其 bin 目录（也会自动探测 fnm）。'
end

function is_cli_subcommand
    contains -- "$argv[1]" status config db admin server deps launch
end

set -l argc (count $argv)
if test $argc -gt 0; and not is_cli_subcommand "$argv[1]"
    for arg in $argv
        if test "$arg" = -h; or test "$arg" = --help
            print_usage
            exit 0
        end
    end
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

if not test -x ./node_modules/.bin/tsx
    npm ci; or exit 1
end

if test $argc -eq 0
    exec ./node_modules/.bin/tsx scripts/cli.ts
else if is_cli_subcommand "$argv[1]"
    exec ./node_modules/.bin/tsx scripts/cli.ts $argv
else
    exec ./node_modules/.bin/tsx scripts/cli.ts launch $argv
end
