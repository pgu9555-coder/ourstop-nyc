#!/usr/bin/env bash
# LOCAL ONLY: test migration 005 against a throwaway PostgreSQL cluster.
#
#   PGTEST_DIR=/some/empty/writable/dir supabase/test_005_local.sh
#
# Starts a cluster that listens on unix sockets in $PGTEST_DIR (port $PGTEST_PORT,
# default 54339), applies: test_004_prelude.sql, schema.sql, 002a, 002b, 003, 004,
# 005, 005 (again, to prove idempotency), then test_005.sql, then test_004.sql again
# (regression: 004's checks must still pass with 005 applied), then a two-session
# concurrency check, prints PASS/FAIL per check, and stops the cluster on exit.
# It never connects to any other host. Needs PostgreSQL 16 binaries (PGBIN) and psql (PSQL).
#
# The server must not run as root. When this runs as root it uses PGTEST_USER
# (default: pgtest, created if missing) for the server process only.

set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
: "${PGTEST_DIR:?set PGTEST_DIR to an empty writable directory}"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PSQL="${PSQL:-psql}"
PORT="${PGTEST_PORT:-54339}"
DATA="$PGTEST_DIR/data"
mkdir -p "$PGTEST_DIR"

if [ "$(id -u)" -eq 0 ]; then
  RUN_AS="${PGTEST_USER:-pgtest}"
  id "$RUN_AS" >/dev/null 2>&1 || useradd -m "$RUN_AS"
  chown "$RUN_AS" "$PGTEST_DIR"
  as_server() { runuser -u "$RUN_AS" -- "$@"; }
else
  as_server() { "$@"; }
fi

P() { "$PSQL" -X -q -h "$PGTEST_DIR" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 "$@"; }

stop_cluster() {
  if [ -f "$DATA/postmaster.pid" ]; then
    as_server "$PGBIN/pg_ctl" -D "$DATA" -m fast stop >/dev/null 2>&1 || true
  fi
}
trap stop_cluster EXIT

# Always a fresh cluster: the tests assume an empty database.
stop_cluster
rm -rf "$DATA"
as_server "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust -E UTF8 >"$PGTEST_DIR/initdb.log" 2>&1
as_server "$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -k $PGTEST_DIR" -l "$PGTEST_DIR/pg.log" -w start >/dev/null

echo "== applying files"
P -d postgres -f "$here/test_004_prelude.sql"
P -d postgres -f "$here/schema.sql"
# Local stand-in for Supabase's realtime publication, so 002b's drop-from-publication path runs.
P -d postgres -c "create publication supabase_realtime; alter publication supabase_realtime add table meet_rooms, meet_people, meet_votes;"
P -d postgres -f "$here/migration_002a_rpcs.sql"
P -d postgres -f "$here/migration_002b_lockdown.sql"
P -d postgres -f "$here/migration_003_limits_codes.sql"
P -d postgres -f "$here/migration_004_rooms_ledger_limits.sql"
P -d postgres -f "$here/migration_005_limits_preview_purge.sql"
P -d postgres -f "$here/migration_005_limits_preview_purge.sql"
echo "PASS migration 005 applies cleanly twice (idempotent)"

summary="$PGTEST_DIR/test_005.out"
: > "$summary"

echo "== SQL checks: migration 005"
P -d postgres -At -f "$here/test_005.sql" | grep -E '^(PASS|FAIL|RESULT)' | tee -a "$summary"

echo "== SQL checks: migration 004 still passes with 005 applied (regression)"
P -d postgres -At -f "$here/test_004.sql" | grep -E '^(PASS|FAIL|RESULT)' | tee -a "$summary"

echo "== concurrency check: two sessions adding expenses to one room at the same time"
P -d postgres -c "select public.create_room('CONC01', 'concurrency');" >/dev/null
# Each session has its own IP: ledger_add allows 60 calls per IP per minute now (005).
gen() {
  local tag="$1" ip="$2" i
  echo "select set_config('request.headers', '{\"cf-connecting-ip\": \"$ip\"}', false);"
  for i in $(seq 1 40); do
    echo "select public.ledger_add('CONC01', jsonb_build_object('id', '$tag-$i', 'title', 'x', 'cents', 100, 'payerId', 'p', 'among', '[]'::jsonb, 'taxTip', false, 'tipPct', 20));"
  done
}
gen A 198.51.100.71 > "$PGTEST_DIR/conc_a.sql"
gen B 198.51.100.72 > "$PGTEST_DIR/conc_b.sql"
P -d postgres -f "$PGTEST_DIR/conc_a.sql" >/dev/null 2>"$PGTEST_DIR/conc_a.err" & pa=$!
P -d postgres -f "$PGTEST_DIR/conc_b.sql" >/dev/null 2>"$PGTEST_DIR/conc_b.err" & pb=$!
wait "$pa" && ra=0 || ra=$?
wait "$pb" && rb=0 || rb=$?
kept="$(P -d postgres -Atc "select count(distinct x ->> 'id') from public.meet_rooms, jsonb_array_elements(bill -> 'expenses') x where code = 'CONC01';")"
if [ "$ra" -eq 0 ] && [ "$rb" -eq 0 ] && [ "$kept" = "80" ]; then
  echo "PASS concurrency: 80 of 80 expenses kept when two sessions add at once" | tee -a "$summary"
else
  echo "FAIL concurrency: kept $kept of 80 (exit codes $ra, $rb)" | tee -a "$summary"
fi

fails="$(grep -c '^FAIL' "$summary" || true)"
echo "== done: $(grep -c '^PASS' "$summary" || true) PASS, $fails FAIL"
if [ "$fails" -ne 0 ]; then exit 1; fi
