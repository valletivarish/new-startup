# Sourced by backup.sh and restore.sh. Where backups live: a Google Cloud Storage bucket, or
# whatever BACKUP_STORE_CMD says. Verbs: put FILE | list (names only) | rm NAME | get NAME DEST.

# envval KEY: the variable if set, else KEY from the repo's .env (no sourcing, so odd values are safe).
envval() {
  local v="${!1:-}"
  if [ -z "$v" ] && [ -f "$ROOT/.env" ]; then
    v="$(grep -E "^$1=" "$ROOT/.env" | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true)"
  fi
  printf '%s' "$v"
}

store() {
  if [ -n "${BACKUP_STORE_CMD:-}" ]; then "$BACKUP_STORE_CMD" "$@"; return; fi
  local bucket; bucket="$(envval BACKUPS_BUCKET)"
  [ -n "$bucket" ] || { echo "BACKUPS_BUCKET is not set" >&2; return 1; }
  local base="gs://$bucket/db"
  case "$1" in
    put)  gcloud storage cp "$2" "$base/" ;;
    list) gcloud storage ls "$base/" | sed 's#.*/##' ;;
    rm)   gcloud storage rm "$base/$2" ;;
    get)  gcloud storage cp "$base/$2" "$3" ;;
  esac
}
