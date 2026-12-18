#!/usr/bin/env bash
set -euo pipefail
umask 077

# Requires two new, isolated Compose projects; neither runs web.
if [[ $# != 2 || $1 != kanban-restore-test-source-* || $2 != kanban-restore-test-target-* ]]; then
  echo 'Usage: restore-credentials.sh kanban-restore-test-source-UNIQUE kanban-restore-test-target-UNIQUE' >&2
  exit 2
fi
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
cd "$root"
export POSTGRES_USER=kanban POSTGRES_DB=restore_test
POSTGRES_PASSWORD=$(openssl rand -hex 32)
export POSTGRES_PASSWORD DATABASE_URL="postgresql://kanban:${POSTGRES_PASSWORD}@postgres:5432/restore_test" APP_BASE_URL=https://restore-test.invalid
source_project=$1 target_project=$2
for project in "$source_project" "$target_project"; do
  if [[ -n $(docker volume ls -q --filter "label=com.docker.compose.project=$project") ||
        -n $(docker ps -aq --filter "label=com.docker.compose.project=$project") ]]; then
    echo 'Refusing to use an existing Compose project or volume' >&2
    exit 2
  fi
done
work=$(mktemp -d)
cleanup() {
  docker compose -p "$source_project" stop postgres >/dev/null 2>&1 || true
  docker compose -p "$target_project" stop postgres >/dev/null 2>&1 || true
  rm -rf -- "$work"
}
trap cleanup EXIT

docker compose -p "$source_project" up --build --no-deps -d --wait postgres >/dev/null
docker compose -p "$source_project" run --build --rm --no-deps -T migrate >/dev/null
sql() { docker compose -p "$1" exec -T postgres psql -X -qAt -v ON_ERROR_STOP=1 -U kanban -d restore_test "${@:2}"; }
sql "$source_project" <<'SQL'
INSERT INTO accounts(id,login,display_name,password_hash,workspace_admin) VALUES
 ('a913a000-e540-4a6a-bf86-911dee4c8171','ready','Ready admin','placeholder for integration fixture',true),
 ('a913a000-e540-4a6a-bf86-911dee4c8172','pending','Pending owner',null,false);
UPDATE accounts SET temp_digest='test-invite-digest',temp_expires=clock_timestamp()+interval '1 day' WHERE login='pending';
INSERT INTO user_sessions VALUES ('test-session-digest','a913a000-e540-4a6a-bf86-911dee4c8171',clock_timestamp()+interval '1 day',false);
INSERT INTO projects(id,code,name) VALUES ('0b72f875-de96-43ef-8878-2a843e763846','RESTORE','Restore fixture');
INSERT INTO project_tokens(id,project_id,name,digest,issued_by,expires_at) VALUES
 ('c3938a49-8eb6-4cc2-ba4c-ffaa3df07f47','0b72f875-de96-43ef-8878-2a843e763846','Saved AI token','test-token-digest',
  'a913a000-e540-4a6a-bf86-911dee4c8171',clock_timestamp()+interval '1 day');
INSERT INTO workspace_tokens(id,name,digest,scope,allow_comments,issued_by,expires_at) VALUES
 ('d4938a49-8eb6-4cc2-ba4c-ffaa3df07f48','Saved global token','test-ws-token-digest','read_write',true,
  'a913a000-e540-4a6a-bf86-911dee4c8171',clock_timestamp()+interval '1 day');
SQL
./scripts/backup.sh "$source_project" restore_test "$work/source.dump"
sql "$source_project" <<'SQL'
DELETE FROM user_sessions;
UPDATE project_tokens SET revoked_at=clock_timestamp();
UPDATE workspace_tokens SET revoked_at=clock_timestamp();
UPDATE accounts SET temp_digest=null,temp_expires=null WHERE login='pending';
SQL

docker compose -p "$target_project" up -d --wait postgres >/dev/null
./scripts/restore.sh "$target_project" restore_test "$work/source.dump" "$work/empty.dump" --apply
actual=$(sql "$target_project" -c "select (select count(*) from user_sessions), (select count(*) from project_tokens where revoked_at is null), (select count(*) from project_tokens), (select count(*) from workspace_tokens where revoked_at is null), (select count(*) from workspace_tokens), (select count(*) from accounts where temp_digest is not null), (select count(*) from projects)")
if [[ $actual != '0|0|1|0|1|0|1' || ! -s $work/empty.dump ]]; then
  printf 'Expected sessions|active project tokens|project token metadata|active workspace tokens|workspace token metadata|pending credentials|projects = 0|0|1|0|1|0|1, got %s\n' "$actual" >&2
  exit 1
fi
printf 'Restore invalidates outstanding credentials and retains token metadata and project data.\n'
