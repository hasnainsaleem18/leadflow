#!/usr/bin/env bash
# Run the backend tests, including database tests, against a throwaway Postgres.
# Needs local Postgres server binaries (set PG_BIN if pg_ctl is not found).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
if [ -z "${PG_BIN:-}" ]; then
  if command -v pg_ctl >/dev/null; then
    PG_BIN="$(dirname "$(command -v pg_ctl)")"
  else
    PG_BIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
  fi
fi
[ -x "$PG_BIN/pg_ctl" ] || { echo "Postgres server binaries not found; set PG_BIN" >&2; exit 1; }

dir="$(mktemp -d)"
# Postgres refuses to run as root, so drop to the postgres user when needed.
run() {
  if [ "$(id -u)" = 0 ]; then (cd "$dir" && runuser -u postgres -- "$@"); else "$@"; fi
}
[ "$(id -u)" = 0 ] && chown postgres "$dir"
cleanup() {
  run "$PG_BIN/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$dir"
}
trap cleanup EXIT

run "$PG_BIN/initdb" -D "$dir/data" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null
# Unix socket only: the server is not reachable over the network.
run "$PG_BIN/pg_ctl" -D "$dir/data" -l "$dir/log" -o "-c listen_addresses='' -k $dir" -w start >/dev/null

cd "$root/backend"
LEADFLOW_TEST_DATABASE_URL="host=$dir user=postgres dbname=postgres" python -m pytest "$@"
