#!/usr/bin/env bash
# Runs the backend on this computer, for every device on the network.
#
#   ./start.sh              on 0.0.0.0:8011
#   PORT=8020 ./start.sh    on another port
#
# It starts the local databases (Docker), brings them up to date and restarts the backend whenever
# the code changes. Ctrl+C stops the backend; "docker compose stop" stops the databases.
#
# It sends no SMS: sign-in codes appear here in the terminal.
set -euo pipefail
cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"

export PORT=${PORT:-8011}

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

if [ -n "$(ss -ltnH "sport = :$PORT")" ]; then
  pid=$(ss -ltnpH "sport = :$PORT" | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)
  fail "Port $PORT is already in use${pid:+ by the program in $(readlink "/proc/$pid/cwd") (process $pid)}.
Stop that program first, or choose another port: PORT=$((PORT + 10)) ./start.sh"
fi
[ -f .env ] || fail ".env is missing. Copy .env.example to .env and fill it in."
# The steps below change the database: never one on another computer.
grep -Eq '^DATABASE_URL=.*@(localhost|127\.0\.0\.1)[:/]' .env ||
  fail "DATABASE_URL in .env isn't on this computer. This script is for the local database only."

# After a pull the packages can be older than the list of what is needed.
if [ package-lock.json -nt node_modules/.package-lock.json ]; then
  say "Installing packages…"
  npm ci --no-audit --no-fund
fi

say "Starting the databases…"
docker compose up -d
sql() { docker compose exec -T postgres psql -U etaan -d etaan -Atc "$1"; }
for try in $(seq 60); do
  sql 'select 1' > /dev/null 2>&1 && docker compose exec -T redis redis-cli ping > /dev/null 2>&1 && break
  [ "$try" -lt 60 ] || fail "The databases didn't start. See: docker compose logs"
  sleep 0.5
done

say "Bringing the database up to date…"
npx prisma generate
npm run db:deploy
# Demo products, orders and staff only in a new database; later only settings that are missing.
if [ "$(sql 'select exists (select 1 from "Product")')" = t ]; then
  npm run db:seed:base
else
  npm run db:seed
fi

wifi=$(ip -4 route get 1.1.1.1 2> /dev/null | grep -o 'src [0-9.]*' | cut -d' ' -f2 || true)
say "Starting the backend. Press Ctrl+C to stop it."
echo "  This computer   http://localhost:$PORT/api"
[ -z "$wifi" ] || echo "  Same Wi-Fi      http://$wifi:$PORT/api"
echo

export OVERVIEW_NEW_FIGURES=true ALPHA_SMS_API_KEY=''
exec npx nest start --watch --preserveWatchOutput
