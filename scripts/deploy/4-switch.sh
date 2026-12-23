#!/bin/bash
# The new code takes the old one's place, the database is upgraded, then the services start.
set -euo pipefail
cd ~; mv app app-old-$(date +%Y%m%d%H%M); mv app-next app; cd app
C="docker compose -p app -f docker-compose.yml -f docker-compose.gcp.yml --profile app --profile mailpit"
docker exec platform-postgres psql -U postgres -d platform -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm'
$C up -d postgres mailpit migrate api worker voice caddy 2>&1 | tail -25
$C logs migrate | tail -3
$C exec -T api node scripts/backfill-contacts.mjs --apply || true
sleep 20; $C ps --format '{{.Name}} {{.Status}}'
