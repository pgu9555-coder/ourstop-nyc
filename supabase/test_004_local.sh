#!/usr/bin/env bash
# LOCAL ONLY: test migration 004 against a throwaway PostgreSQL cluster.
#
#   PGTEST_DIR=/some/empty/writable/dir supabase/test_004_local.sh
#
# Starts a cluster that listens on unix sockets in $PGTEST_DIR (port $PGTEST_PORT,
# default 54329), applies: test_004_prelude.sql, schema.sql, 002a, 002b, 003, 004, 004
# (again, to prove idempotency), then test_004.sql and a two-session concurrency check,
# prints PASS/FAIL per check, and stops the cluster on exit. It never connects to any
# other host. Needs PostgreSQL 16 binaries (PGBIN) and psql (PSQL).
#
# The server must not run as root. When this runs as root it uses PGTEST_USER
# (default: pgtest, created if missing) for the server process only.

set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
: "${PGTEST_DIR:?set PGTEST_DIR to an empty writable directory}"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PSQL="${PSQL:-psql}"
PORT="${PGTEST_PORT:-54329}"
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

# Always a fresh cluster: the test assumes an empty database.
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
P -d postgres -f "$here/migration_004_rooms_ledger_limits.sql"
echo "PASS migration 004 applies cleanly twice (idempotent)"

echo "== SQL checks"
out="$PGTEST_DIR/test_004.out"
P -d postgres -At -f "$here/test_004.sql" | grep -E '^(PASS|FAIL|RESULT)' | tee "$out"

echo "== concurrency check: two sessions adding expenses to one room at the same time"
P -d postgres -c "select public.create_room('CONC01', 'concurrency');" >/dev/null
gen() {
  local tag="$1" i
  for i in $(seq 1 40); do
    echo "select public.ledger_add('CONC01', jsonb_build_object('id', '$tag-$i', 'title', 'x', 'cents', 100, 'payerId', 'p', 'among', '[]'::jsonb, 'taxTip', false, 'tipPct', 20));"
  done
}
gen A > "$PGTEST_DIR/conc_a.sql"
gen B > "$PGTEST_DIR/conc_b.sql"
P -d postgres -f "$PGTEST_DIR/conc_a.sql" >/dev/null 2>"$PGTEST_DIR/conc_a.err" & pa=$!
P -d postgres -f "$PGTEST_DIR/conc_b.sql" >/dev/null 2>"$PGTEST_DIR/conc_b.err" & pb=$!
wait "$pa" && ra=0 || ra=$?
wait "$pb" && rb=0 || rb=$?
kept="$(P -d postgres -Atc "select count(distinct x ->> 'id') from public.meet_rooms, jsonb_array_elements(bill -> 'expenses') x where code = 'CONC01';")"
if [ "$ra" -eq 0 ] && [ "$rb" -eq 0 ] && [ "$kept" = "80" ]; then
  echo "PASS concurrency: 80 of 80 expenses kept when two sessions add at once" | tee -a "$out"
else
  echo "FAIL concurrency: kept $kept of 80 (exit codes $ra, $rb)" | tee -a "$out"
fi

fails="$(grep -c '^FAIL' "$out" || true)"
echo "== done: $(grep -c '^PASS' "$out" || true) PASS, $fails FAIL"
if [ "$fails" -ne 0 ]; then exit 1; fi
