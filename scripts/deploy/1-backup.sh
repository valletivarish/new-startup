#!/bin/bash
# Everything needed to go back: settings, database, code, and the images that run now.
set -euo pipefail
cd ~; T=$(date +%Y%m%d)
cp -p app/.env env.backup-$T; chmod 600 env.backup-$T
docker exec platform-postgres pg_dump -U postgres -Fc platform > db-before-$T.dump; chmod 600 db-before-$T.dump
docker exec -i platform-postgres pg_restore -l < db-before-$T.dump | grep -c 'TABLE DATA' | sed 's/^/tables in the dump: /'
ls -la db-before-$T.dump env.backup-$T
tar czf app-prev-$T.tgz app; ls -la app-prev-$T.tgz
for i in api worker migrate voice; do docker tag app-$i:latest app-$i:prev; done
docker images --format '{{.Repository}}:{{.Tag}}' | grep prev
