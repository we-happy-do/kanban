#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 3 || ! $1 =~ ^[a-z0-9][a-z0-9_-]*$ || ! $2 =~ ^[a-z_][a-z0-9_]{0,62}$ ]]; then
  printf 'Usage: %s COMPOSE_PROJECT DATABASE NEW_DUMP_PATH\n' "$0" >&2
  exit 2
fi
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
project=$1 db=$2 output=$3
compose=(docker compose --project-directory "$root" -f "$root/compose.yaml" -p "$project")
[[ ! -e $output && ! -L $output ]] || { printf 'Refusing to overwrite %s\n' "$output" >&2; exit 2; }
tmp=$(mktemp -- "$(dirname -- "$output")/.kanban-dump.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
"${compose[@]}" exec -T postgres sh -ec 'exec pg_dump -U "$POSTGRES_USER" -d "$1" -Fc --no-owner --no-privileges' sh "$db" > "$tmp"
"${compose[@]}" exec -T postgres pg_restore --list < "$tmp" > /dev/null
ln -- "$tmp" "$output"
printf 'Backup created: %s\n' "$output"
