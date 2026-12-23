#!/bin/bash
set -euo pipefail
cd ~/app-next
C="docker compose -p app -f docker-compose.yml -f docker-compose.gcp.yml --profile app --profile mailpit"
date; $C build migrate 2>&1 | tail -5; $C build api worker 2>&1 | tail -5; date; $C build voice 2>&1 | tail -5; date
docker images --format '{{.Repository}}:{{.Tag}} {{.CreatedSince}} {{.Size}}' | grep '^app-'; df -h / | tail -1; free -m | head -2
