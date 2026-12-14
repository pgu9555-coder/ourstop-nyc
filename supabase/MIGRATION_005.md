# Migration 005: limits on the write RPCs, room preview, idle purge

File: `supabase/migration_005_limits_preview_purge.sql`. Run after 002a, 002b, 003 and 004.
Tested only on a local PostgreSQL 16 (`supabase/test_005_local.sh`), never on the production project.

## What it changes

1. **Rate limits on the write RPCs.** Each call counts in `meet_rate` for its visitor IP and minute,
   using the same `meet_rate_hit` as 004. Calls over the limit raise `rate_limited` (P0001):

   | RPC | per IP per minute |
   |---|---|
   | `vote`, `unvote` | 300 (shared campus/dorm networks) |
   | `update_room`, `update_person` | 60 |
   | `remove_person` | 30 |
   | `ledger_add`, `ledger_update`, `ledger_remove` | 60 each |

   The bodies are otherwise the same as their current definitions. `remove_person` was a SQL
   function and is now PL/pgSQL so it can hold the check.

2. **`room_preview(p_code text) returns json`.** Returns `{"name", "host", "count"}` for a room, or
   `null` for an unknown or malformed code. `host` is the first word of the first person's name,
   `count` is the number of people. Nothing else is returned: no origins, Venmo handles or admin
   hash. Limit 1200 per minute per IP, since all previews come from Vercel's egress IP. Callable by `anon` only.

3. **`purge_idle_rooms() returns int`.** Deletes up to 200 rooms untouched for 90 days (their people
   and votes cascade) and returns the count. Limit 10 per minute per IP. Callable by `anon` only.
   `create_room` keeps its own purge (50 per call), unchanged.

`api/r.js` calls `room_preview` for `/r/CODE` previews. If `room_preview` is missing (404, before this
migration runs), it falls back to `get_room`, which is the old behaviour. The app and the preview work
either way. The preview cache is now `s-maxage=15, stale-while-revalidate=30`, so a deleted room
drops out of link previews within about 15 seconds.

## How to run

Supabase dashboard -> SQL Editor -> New query -> paste `migration_005_limits_preview_purge.sql` -> Run.
It is idempotent and runs in one transaction. Then check:

```sql
select public.room_preview('SOMECODE');        -- null, or {"name":..,"host":..,"count":..}
select public.purge_idle_rooms();              -- number of long-idle rooms deleted (often 0)
select has_function_privilege('anon', 'public.room_preview(text)', 'execute');  -- true
```

The GitHub Action `supabase-keepalive.yml` now calls `purge_idle_rooms` daily and prints the count.
A 404 there means this migration has not run yet; the job prints a note and still passes.

## Effects to know about

- A legitimate burst of writes from one IP (for example a shared office network) can now hit the
  limits. The app shows the existing rate-limit message. Each limit is per IP per minute.
- The limits are per IP from `cf-connecting-ip` or the first `x-forwarded-for` entry, as in 004.
  They slow scripts; they are not a hard guarantee.
- Calls that fail with another error (for example "Expense not found") roll back, so they do not
  count toward the limit.

## Local test

```
PGTEST_DIR=/some/empty/writable/dir supabase/test_005_local.sh
```

Applies the files in order (prelude, schema, 002a, 002b, 003, 004, 005, 005 again), runs
`test_005.sql`, re-runs `test_004.sql` as a regression check, and runs a two-session concurrency check.
It prints PASS/FAIL per check and exits non-zero on any FAIL.

## Rollback

Migration 005 has no data changes. To go back to the 004 behaviour, re-run the earlier files in
this order (each is idempotent and restores the definitions they contain), then drop the two new functions:

```sql
-- 1. re-run in the SQL Editor, in this order: 002a_rpcs, 003_limits_codes, 004_rooms_ledger_limits
-- 2. then:
drop function if exists public.room_preview(text);
drop function if exists public.purge_idle_rooms();
```

Re-running 002a, 003 and 004 in that order brings back the 004 definitions of every function 005 changed.
After rollback, `api/r.js` gets a 404 from `room_preview` and falls back to `get_room`. The daily
purge step in the keepalive workflow prints the 404 note and passes. The rate-limit lines are removed
with the function bodies. The `meet_rate` table stays; it is needed by 004 anyway.
