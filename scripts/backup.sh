#!/usr/bin/env bash
# Daily database backup: dump, check the dump reads back, upload off the VM, delete old ones.
# Run by cron on the VM (docs/deploy.md). A failure exits non-zero, says why on stderr, and, if
# BACKUP_PING_URL is set (healthchecks.io style), pings <url>/fail; success pings <url>. Because
# that service also alerts when no ping arrives at all, a cron that never ran is caught too.
#
# Settings come from the environment or the repo's .env (names only here, values never printed):
#   BACKUPS_BUCKET         bucket name, no gs://  (required unless BACKUP_STORE_CMD is set)
#   BACKUP_RETENTION_DAYS  delete uploads older than this (default 14)
#   BACKUP_PING_URL        optional dead-man's-switch URL
#   PG_CONTAINER           postgres container (default platform-postgres)
#   BACKUP_STORE_CMD       replaces the cloud upload; called as: CMD put FILE | list | rm NAME | get NAME DEST
#                          (this is how the restore test runs without the cloud)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=scripts/backup-store.sh
. "$ROOT/scripts/backup-store.sh"

PG="${PG_CONTAINER:-platform-postgres}"
KEEP="$(envval BACKUP_RETENTION_DAYS)"; KEEP="${KEEP:-14}"
PING="$(envval BACKUP_PING_URL)"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$(mktemp -d)/platform-$STAMP.dump"

finish() {
  status=$?
  rm -rf "$(dirname "$FILE")"
  if [ "$status" -ne 0 ]; then
    echo "BACKUP FAILED (exit $status) at $(date -u +%FT%TZ)" >&2
    [ -n "$PING" ] && curl -fsS -m 10 "$PING/fail" >/dev/null 2>&1 || true
  fi
}
trap finish EXIT

case "$KEEP" in ''|*[!0-9]*) echo "BACKUP_RETENTION_DAYS must be a number" >&2; exit 2;; esac

# Custom format is compressed and lets restore pick parts. Superuser dump keeps object owners.
docker exec "$PG" pg_dump -U postgres -d platform -Fc > "$FILE"
[ -s "$FILE" ] || { echo "dump is empty" >&2; exit 1; }
# A dump that pg_restore cannot list is not a backup.
docker exec -i "$PG" pg_restore --list < "$FILE" > /dev/null

store put "$FILE"
echo "uploaded $(basename "$FILE") ($(wc -c < "$FILE" | tr -d ' ') bytes)"

# Remove old ones. Names carry their UTC time, so a string compare is a date compare. Only
# names that match our own pattern are ever deleted.
CUTOFF="$(date -u -d "$KEEP days ago" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -v-"$KEEP"d +%Y%m%dT%H%M%SZ)"
store list | while read -r name; do
  case "$name" in
    platform-[0-9]*T[0-9]*Z.dump)
      stamp="${name#platform-}"; stamp="${stamp%.dump}"
      if [[ "$stamp" < "$CUTOFF" ]]; then store rm "$name"; echo "removed $name (older than $KEEP days)"; fi ;;
  esac
done

[ -n "$PING" ] && curl -fsS -m 10 "$PING" >/dev/null 2>&1 || true
echo "OK backup $STAMP"
