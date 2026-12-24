#!/usr/bin/env bash
# Puts the newest main live: back up, build, restart what changed, check. Also used for the first start.
set -euo pipefail
cd "$(dirname "$0")/.."
compose() { docker compose -f docker-compose.prod.yml --env-file .env.prod "$@"; }
git pull --ff-only
if [ -n "$(compose ps -q postgres)" ]; then deploy/backup.sh; fi
compose up -d --build --wait --remove-orphans
site="$(sed -n 's/^SITE_ADDRESS=//p' .env.prod)"
for _ in $(seq 30); do
  if curl -fsS -m 5 "https://$site/api/health" && curl -fsS -m 5 "https://$site/sync/health"; then
    echo; echo "Live: https://$site at $(git log -1 --format='%h %s')"
    docker image prune -f > /dev/null
    echo "Now run from the laptop: npm run check:live -- https://$site"
    exit 0
  fi
  sleep 2
done
echo "The site does not answer. Look at: docker compose -f docker-compose.prod.yml --env-file .env.prod logs --tail 50"
exit 1
