#!/usr/bin/env sh
# Pulls the latest main and redeploys. Run on the server, from the project folder:
#   cd /opt/etaan-backend && sh scripts/deploy.sh
set -eu
cd "$(dirname "$0")/.."

git fetch --quiet origin main
git reset --hard origin/main

compose="docker compose -f docker-compose.prod.yml"
$compose build api
# Recreates only what changed. Migrations run as the API starts.
$compose up -d --remove-orphans

# Wait until the API reports healthy (database and Redis answer).
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4600/api/health || true)
  if [ "$code" = "200" ]; then
    echo "Deployed $(git rev-parse --short HEAD): API is healthy."
    $compose ps --format '{{.Service}}: {{.Status}}'
    exit 0
  fi
  sleep 2
done
echo "The API did not become healthy. Last logs:" >&2
$compose logs --tail=50 api worker >&2
exit 1
