# Migration 004: per-visitor limits, room admin token, idle purge, RSVP, atomic ledger ops

Run after 002a, 002b and 003. One file, one run: `supabase/migration_004_rooms_ledger_limits.sql`
(a single transaction, safe to re-run). Existing rooms and data are not changed.

## What it adds

**Per-visitor rate limits** (table `meet_rate`, private; helpers `meet_client_ip()`, `meet_rate_hit(action, limit)`)
- `create_room`: 6 per minute per IP (both overloads).
- `get_room`: 240 per minute per IP. `get_room` is now VOLATILE because it writes the counter.
- `add_person`: 30 per minute per IP.
- Create brake (site-wide, `meet_rooms_create_brake`): 120 -> 600 per minute.
- Client error when limited: `rate_limited` (SQLSTATE P0001). The client currently shows the raw text.

**Room admin token**
- `meet_rooms.admin_hash` (sha256 hex of the token; never returned by `get_room` or `create_room`).
- `create_room(p_code, p_name, p_admin)`: the token must be at least 16 characters. The old 2-argument
  `create_room` still works and creates a room without a token.
- `delete_room(p_code, p_admin) returns boolean`: deletes the room, its people and votes if the token matches.
  Returns `false` otherwise, including for rooms without a token.

**Idle purge**: each `create_room` first deletes up to 50 rooms with `updated_at` older than 90 days
(their people and votes cascade). The activity touch now also runs on deletes of people and votes.

**RSVP**: `meet_people.rsvp` (`in` | `maybe` | `out` | null). `update_person` accepts `{"rsvp": ...}`;
null or "" clears it. `get_room` returns it in `people`.

**Atomic ledger ops** (fix for the read-then-write race on the bill):
- `ledger_add(p_code, p_expense jsonb)`: appends the expense. If the same id exists, it is replaced in place,
  so a retry is safe.
- `ledger_update(p_code, p_expense_id, p_expense jsonb)`: replaces by id. Errors if the expense is missing.
- `ledger_remove(p_code, p_expense_id)`: removes by id. No error if it is already gone.
- They lock the room row, change only `bill.expenses`, and keep `kind`, `origin`, `paid` and `hostId`.
  The size cap (200000 bytes) is the same as `update_room`. The "changed" broadcast comes from the existing
  `meet_rooms` trigger.
- Expense shape: `{id, title, cents (integer > 0), payerId, among[], taxTip, tipPct}`. The database checks
  `id` and `cents` and does not check the other fields.

Grants: anon may call the RPCs listed above. Helpers and tables are not granted to anon, authenticated or public.
`meet_rate` has RLS on and no policies.

## How to apply

1. Optional: back up the three `meet_` tables (Dashboard -> Database -> Backups).
2. SQL Editor -> New query -> paste `supabase/migration_004_rooms_ledger_limits.sql` -> Run.
   It needs 002a, 002b and 003 already applied.
3. Check (SQL Editor, inside `begin; ... rollback;` if you want nothing kept):
   - `select has_function_privilege('anon', 'public.ledger_add(text, jsonb)', 'execute');` -> `true`
   - `select has_function_privilege('anon', 'public.meet_rate_hit(text, integer)', 'execute');` -> `false`
   - `select provolatile from pg_proc where oid = 'public.get_room(text)'::regprocedure;` -> `v`
4. The old frontend keeps working: it calls the 2-argument `create_room`, `get_room`, `add_person`,
   `update_person` and the ledger through `update_room`. Nothing in the client has to change to use the
   new behaviour, but the new ledger RPCs are only used once the client calls them.

## Before you rely on this

- **Per-IP limits are soft.** The key is `cf-connecting-ip`, else the first `x-forwarded-for` entry, else
  the shared bucket `unknown`. Those headers come from the caller, so a script can change its own key.
  A bursting script is slowed, not stopped. Callers with no IP header share one bucket.
- **Shared networks.** Many people behind one NAT (a school, an office) share 6 room creations per minute
  and 240 `get_room` calls per minute. Watch for `rate_limited` reports.
- **The client message.** `rate_limited` is shown as "Too many tries from this network. Wait a minute and try again."
  (`friendlyError` in `js/app.js`).
- **Admin token** is unsalted sha256. Use it only for the random token the client generates.
  Rooms created before this migration have no token and cannot be deleted through `delete_room`.
- **Expense add / edit / delete use the new ledger RPCs** (`CloudStore.ledgerAdd/ledgerUpdate/ledgerRemove`).
  Paid ticks and person removal still go through `saveLedger` (read, merge, write), so that race remains for those.

## Rollback

Each part can be undone on its own. Run the steps in this order, in the SQL Editor (or `psql`):

1. **Put back the 002a and 003 definitions.** Both files are idempotent. This restores `get_room`,
   `create_room` (2-argument), `add_person`, `update_person` (no rsvp), the 120/min create brake, the
   insert/update-only touch triggers, and the 003 limits.
   ```
   -- run supabase/migration_002a_rpcs.sql, then supabase/migration_003_limits_codes.sql
   ```
2. **Drop the new functions** (this removes the admin token, purge, rate and ledger RPCs):
   ```sql
   begin;
   drop function if exists public.ledger_add(text, jsonb);
   drop function if exists public.ledger_update(text, text, jsonb);
   drop function if exists public.ledger_remove(text, text);
   drop function if exists public.meet_ledger_apply(text, text, text, jsonb);
   drop function if exists public.delete_room(text, text);
   drop function if exists public.create_room(text, text, text);
   drop function if exists public.meet_create_room(text, text, text);
   drop function if exists public.meet_admin_hash(text);
   drop function if exists public.meet_rate_hit(text, int);
   drop function if exists public.meet_client_ip();
   drop table if exists public.meet_rate;
   commit;
   notify pgrst, 'reload schema';
   ```
3. **Optional: drop the data columns.** This loses the stored admin hashes and RSVPs. Leaving them is harmless
   (old code ignores them).
   ```sql
   alter table public.meet_rooms  drop column if exists admin_hash;
   alter table public.meet_people drop column if exists rsvp;
   ```

Step 1 alone already removes the rate limits, the purge, the delete-touch, the rsvp output and the bigger
brake. Step 2 is needed only to remove the new RPCs.
