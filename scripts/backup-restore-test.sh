#!/usr/bin/env bash
# Real restore test, no cloud: dump a throwaway Postgres that has the project's init scripts and
# migrations plus some rows, restore the dump into a second clean one, compare every table.
# Also proves backup.sh uploads, removes old uploads and signals failure, and restore.sh `latest`.
# Needs Docker and pnpm. Starts two containers named p3-bk-*, removes them (and its temp dir) at the end.
#   ./scripts/backup-restore-test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMG=pgvector/pgvector:pg16
SRC=p3-bk-src; DST=p3-bk-dst; SRC_PORT=55441
WORK="$(mktemp -d)"
cleanup() { docker rm -f "$SRC" "$DST" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
cleanup; mkdir -p "$WORK" ; trap cleanup EXIT

start() { # name [port]
  docker run -d --name "$1" ${2:+-p "$2:5432"} -e POSTGRES_PASSWORD=su -e POSTGRES_DB=platform \
    -e POSTGRES_APP_PASSWORD=app_$$ -e POSTGRES_MIGRATOR_PASSWORD=mig_$$ \
    -v "$ROOT/docker/postgres/init:/docker-entrypoint-initdb.d:ro" "$IMG" >/dev/null
  # The init scripts restart postgres once; wait for the final, ready server.
  for _ in $(seq 60); do
    docker exec "$1" pg_isready -U postgres -d platform -h 127.0.0.1 >/dev/null 2>&1 \
      && docker exec "$1" test -f /var/lib/postgresql/data/postmaster.pid \
      && ! docker logs "$1" 2>&1 | tail -3 | grep -q "init process complete; ready" || { sleep 1; continue; }
    sleep 2; return 0
  done
  echo "postgres $1 did not start" >&2; exit 1
}
sql() { docker exec -i "$1" psql -U postgres -d platform -v ON_ERROR_STOP=1 -qAt; }

echo "== source database: init scripts + migrations + rows"
start "$SRC" "$SRC_PORT"; start "$DST"
(cd "$ROOT" && DATABASE_MIGRATION_URL="postgresql://platform_migrator:mig_$$@127.0.0.1:$SRC_PORT/platform" \
  pnpm --silent --filter @platform/db migrate)
sql "$SRC" <<'SQL'
INSERT INTO organizations (name, slug) SELECT 'Org ' || g, 'org-' || g FROM generate_series(1, 25) g;
SQL

# Per table: row count and a hash of every row, across all non-system schemas.
fingerprint() {
  sql "$1" <<'SQL'
SELECT table_schema || '.' || table_name || ' ' ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text || ' ' ||
  (xpath('/row/c/text()', query_to_xml(format('select md5(coalesce(string_agg(t::text, '','' order by t::text), '''')) as c from %I.%I t', table_schema, table_name), false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY 1;
SQL
}
fingerprint "$SRC" > "$WORK/src.txt"
echo "$(wc -l < "$WORK/src.txt" | tr -d ' ') tables, $(grep -c ' 0 ' "$WORK/src.txt" | tr -d ' ') empty; organizations: $(grep '^public.organizations ' "$WORK/src.txt")"

# The "cloud" is a directory; the store script is the BACKUP_STORE_CMD override.
mkdir "$WORK/bucket"
cat > "$WORK/store" <<STORE
#!/bin/sh
B="$WORK/bucket"
case "\$1" in put) cp "\$2" "\$B/";; list) ls "\$B";; rm) rm "\$B/\$2";; get) cp "\$B/\$2" "\$3";; esac
STORE
chmod +x "$WORK/store"
touch "$WORK/bucket/platform-20200101T000000Z.dump" "$WORK/bucket/notes.txt"   # an old backup, and a stranger

echo "== backup.sh"
PG_CONTAINER="$SRC" BACKUP_STORE_CMD="$WORK/store" BACKUP_RETENTION_DAYS=14 "$ROOT/scripts/backup.sh"
[ ! -e "$WORK/bucket/platform-20200101T000000Z.dump" ] || { echo "FAIL: old backup not removed"; exit 1; }
[ -e "$WORK/bucket/notes.txt" ] || { echo "FAIL: a file that is not ours was deleted"; exit 1; }
[ "$(ls "$WORK/bucket" | grep -c '^platform-.*\.dump$')" = 1 ] || { echo "FAIL: expected one backup"; exit 1; }

echo "== failure is loud: a store that cannot upload"
printf '#!/bin/sh\nexit 7\n' > "$WORK/badstore"; chmod +x "$WORK/badstore"
if PG_CONTAINER="$SRC" BACKUP_STORE_CMD="$WORK/badstore" "$ROOT/scripts/backup.sh" 2> "$WORK/err.txt"; then
  echo "FAIL: backup said OK with a broken store"; exit 1
fi
grep -q "BACKUP FAILED" "$WORK/err.txt" || { echo "FAIL: no failure message"; exit 1; }
echo "ok: $(cat "$WORK/err.txt")"

echo "== restore.sh latest into a clean database"
fingerprint "$DST" | grep -v ' 0 ' > /dev/null && { echo "FAIL: destination is not clean"; exit 1; }
PG_CONTAINER="$DST" BACKUP_STORE_CMD="$WORK/store" "$ROOT/scripts/restore.sh" latest
fingerprint "$DST" > "$WORK/dst.txt"
if diff "$WORK/src.txt" "$WORK/dst.txt"; then
  echo "PASS: $(wc -l < "$WORK/dst.txt" | tr -d ' ') tables match (row counts and row hashes)"
else
  echo "FAIL: restored data differs"; exit 1
fi
# Privileges survive: the app role can still read, the migrator still owns.
sql "$DST" <<'SQL' | grep -qx 'true|platform_migrator' || { echo "FAIL: privileges or owner lost"; exit 1; }
SELECT has_table_privilege('platform_app', 'public.organizations', 'SELECT') || '|' || tableowner FROM pg_tables WHERE tablename = 'organizations';
SQL
echo "PASS: platform_app can read, platform_migrator owns"

# The rollback case: the database already has the schema (migrate ran, pg-boss exists) plus a row written
# after the backup. The restore must replace it, and a dump that cannot be read must leave it untouched.
echo "== restore.sh into a database that already has the schema"
sql "$DST" <<'SQL'
INSERT INTO organizations (name, slug) VALUES ('after backup', 'after-backup');
SQL
echo junk > "$WORK/bad.dump"
if PG_CONTAINER="$DST" "$ROOT/scripts/restore.sh" "$WORK/bad.dump" 2>/dev/null; then echo "FAIL: bad dump accepted"; exit 1; fi
[ "$(sql "$DST" <<<"SELECT count(*) FROM organizations WHERE slug='after-backup'")" = 1 ] || { echo "FAIL: bad dump changed data"; exit 1; }
PG_CONTAINER="$DST" BACKUP_STORE_CMD="$WORK/store" "$ROOT/scripts/restore.sh" latest
fingerprint "$DST" > "$WORK/dst2.txt"
diff "$WORK/src.txt" "$WORK/dst2.txt" && echo "PASS: restore over an existing schema matches the backup; the later row is gone"
sql "$DST" <<'SQL' | grep -qx 'true|platform_migrator' || { echo "FAIL: privileges or owner lost"; exit 1; }
SELECT has_table_privilege('platform_app', 'public.organizations', 'SELECT') || '|' || tableowner FROM pg_tables WHERE tablename = 'organizations';
SQL
echo "PASS: privileges and owner intact after restore over an existing schema"
