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

# Wait for the API to answer.
for i in $(seq 1 60); do
  # Any HTTP answer will do (the route itself needs sign-in); 000 means nothing is listening yet.
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4600/api/v1/user/me || true)
  if [ "$code" != "000" ]; then
    echo "Deployed $(git rev-parse --short HEAD): API is up."
    exit 0
  fi
  sleep 2
done
echo "The API did not come up. Last logs:" >&2
$compose logs --tail=50 api >&2
exit 1
