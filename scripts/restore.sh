#!/usr/bin/env bash
# Restore a backup made by scripts/backup.sh into the running Postgres container.
# REPLACES the contents of the platform database. Stop the api, worker and voice first
# (docs/deploy.md "Roll back"), start them again afterwards.
#
# Usage:
#   ./scripts/restore.sh /path/to/platform-20261222T210000Z.dump
#   ./scripts/restore.sh latest              # newest upload in the backups bucket
#   ./scripts/restore.sh platform-<stamp>.dump   # a named upload
# Env: PG_CONTAINER (default platform-postgres), BACKUPS_BUCKET / BACKUP_STORE_CMD as in backup.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=scripts/backup-store.sh
. "$ROOT/scripts/backup-store.sh"
PG="${PG_CONTAINER:-platform-postgres}"
SRC="${1:-}"
[ -n "$SRC" ] || { sed -n '2,10p' "$0" >&2; exit 1; }

if [ ! -f "$SRC" ]; then
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  NAME="$SRC"
  if [ "$SRC" = latest ]; then
    # "|| true": an empty bucket must reach the message below, not stop the script silently.
    NAME="$(store list | { grep -E '^platform-[0-9]+T[0-9]+Z\.dump$' || true; } | sort | tail -1)" || NAME=""
  fi
  [ -n "$NAME" ] || { echo "no backup found" >&2; exit 1; }
  echo "fetching $NAME"
  store get "$NAME" "$TMP/$NAME"
  SRC="$TMP/$NAME"
fi

docker exec -i "$PG" pg_restore --list < "$SRC" > /dev/null || { echo "not a readable dump: $SRC" >&2; exit 1; }
echo "restoring $SRC into $PG"
# One transaction: wipe every non-system schema, then replay the dump as plain SQL. A failure rolls back to
# the old data. --clean is not used: it cannot drop pg-boss partition constraints, so it fails on a live database.
# public is dropped too (the dump brings back its objects, extensions and grants) and recreated for the migrator.
{
  cat <<'SQL'
SET client_min_messages = warning;
DO $$ DECLARE s text; BEGIN
  FOR s IN SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' LOOP
    EXECUTE format('DROP SCHEMA %I CASCADE', s);
  END LOOP;
END $$;
CREATE SCHEMA public AUTHORIZATION platform_migrator;
GRANT USAGE ON SCHEMA public TO platform_app;
SQL
  docker exec -i "$PG" pg_restore -f - < "$SRC"
} | docker exec -i "$PG" psql -U postgres -d platform -v ON_ERROR_STOP=1 --single-transaction -q > /dev/null
echo "OK restore complete"
