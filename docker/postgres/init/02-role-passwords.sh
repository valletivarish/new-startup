#!/bin/sh
# Sets the real passwords of the two application roles on first boot of the data volume.
#
# 00-extensions-and-roles.sql creates the roles with local-development passwords so the API test
# harness (which copies only the .sql files) and a plain `docker compose up postgres` need no .env.
# Compose passes POSTGRES_APP_PASSWORD / POSTGRES_MIGRATOR_PASSWORD; production requires them
# (docker-compose.gcp.yml), so a production volume never keeps the development passwords.
# Runs while Postgres listens on its unix socket only, so the defaults are never reachable.
# An existing volume does not re-run this: rotate it by hand (docs/deploy.md, "Rotate database passwords").
set -eu
[ -n "${POSTGRES_APP_PASSWORD:-}" ] && [ -n "${POSTGRES_MIGRATOR_PASSWORD:-}" ] || {
  echo "02-role-passwords: POSTGRES_APP_PASSWORD / POSTGRES_MIGRATOR_PASSWORD not set; keeping the development passwords" >&2
  exit 0
}
# psql quotes the variables itself (:'name'), so any password character is safe here.
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v app="$POSTGRES_APP_PASSWORD" -v mig="$POSTGRES_MIGRATOR_PASSWORD" <<'SQL'
ALTER ROLE platform_app PASSWORD :'app';
ALTER ROLE platform_migrator PASSWORD :'mig';
SQL
