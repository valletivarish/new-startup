#!/bin/bash
# The new version against a COPY of the live database, on this server, before the real one is touched.
set -euo pipefail
cd ~/app-next
C="docker compose -p app -f docker-compose.yml -f docker-compose.gcp.yml --profile app --profile mailpit"
val() { grep "^$1=" .env | cut -d= -f2-; }
Q="docker exec -i platform-postgres psql -U postgres"
$Q -tAc "select 1 from pg_database where datname='platform_check'" | grep -q 1 || $Q -c 'create database platform_check'
$Q -tAc "select datacl from pg_database where datname='platform'"
$Q -c 'grant create, connect, temp on database platform_check to platform_migrator' -c 'grant connect on database platform_check to platform_app' >/dev/null
docker exec -i platform-postgres pg_restore -U postgres -d platform_check < "$(ls -t ~/db-before-*.dump | head -1)" 2>&1 | tail -3
$C run --rm --no-deps -T -e DATABASE_MIGRATION_URL="postgresql://platform_migrator:$(val POSTGRES_MIGRATOR_PASSWORD)@postgres:5432/platform_check" migrate 2>&1 | tail -4
$Q -d platform_check -tAc "select 'users '||(select count(*) from users)||', migrations '||(select count(*) from drizzle.__drizzle_migrations)"
docker ps -a --format '{{.Names}}' | grep -qx chk-api || $C run -d --no-deps --name chk-api -e DATABASE_URL="postgresql://platform_app:$(val POSTGRES_APP_PASSWORD)@postgres:5432/platform_check" api >/dev/null
for i in $(seq 1 30); do docker exec chk-api node -e "fetch('http://127.0.0.1:3001/health').then(async r=>{console.log(r.status, await r.text());process.exit(r.ok?0:1)}).catch(()=>process.exit(1))" && break; sleep 2; done
# Afterwards: docker stop chk-api; docker container rm chk-api; docker exec platform-postgres psql -U postgres -c "drop database platform_check"
docker logs chk-api 2>&1 | grep -iE '"level":(50|60)|error' | head -5 || true
