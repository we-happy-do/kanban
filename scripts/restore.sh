#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 5 || ! $1 =~ ^[a-z0-9][a-z0-9_-]*$ || ! $2 =~ ^[a-z_][a-z0-9_]{0,62}$ || $5 != --apply || ! -r $3 ]]; then
  printf 'Usage: %s COMPOSE_PROJECT DATABASE SOURCE_DUMP NEW_PRE_RESTORE_DUMP --apply\n' "$0" >&2
  printf 'WARNING: restores data into the specified database. Stop web and all writers first.\n' >&2
  exit 2
fi
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
project=$1 db=$2 input=$3 before=$4
compose=(docker compose --project-directory "$root" -f "$root/compose.yaml" -p "$project")
if [[ -n $("${compose[@]}" ps -q --status running web) ]]; then
  printf 'Refusing restore while web is running in %s.\n' "$project" >&2
  exit 2
fi
case "$db" in postgres|template0|template1) printf 'System database is not a valid restore target.\n' >&2; exit 2;; esac
"${compose[@]}" exec -T postgres pg_restore --list < "$input" > /dev/null
printf 'WARNING: restoring %s into %s/%s. Target must have an empty schema.\n' "$input" "$project" "$db" >&2
"$root/scripts/backup.sh" "$project" "$db" "$before"
# Stage the trusted dump before sending any SQL. Restore and credential invalidation
# commit together; conflicting existing objects fail without being overwritten.
sql=$(mktemp)
trap 'rm -f -- "$sql"' EXIT
"${compose[@]}" exec -T postgres pg_restore --file=- --no-owner --no-privileges < "$input" > "$sql"
{
  printf '\nDELETE FROM public.user_sessions;\n'
  printf 'UPDATE public.project_tokens SET revoked_at = clock_timestamp() WHERE revoked_at IS NULL;\n'
  printf 'UPDATE public.workspace_tokens SET revoked_at = clock_timestamp() WHERE revoked_at IS NULL;\n'
  printf 'UPDATE public.accounts SET temp_digest = NULL, temp_expires = NULL WHERE temp_digest IS NOT NULL;\n'
} >> "$sql"
"${compose[@]}" exec -T postgres sh -ec 'exec psql -X -q -U "$POSTGRES_USER" -d "$1" --single-transaction --set=ON_ERROR_STOP=1 --file=-' sh "$db" < "$sql" >/dev/null
printf 'Restore completed with sessions, tokens and temporary credentials invalidated: %s/%s\n' "$project" "$db"
