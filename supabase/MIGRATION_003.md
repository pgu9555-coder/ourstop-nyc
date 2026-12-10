# Migration 003: longer room codes and abuse limits

Run after 002a + 002b (already live). Zero downtime: old 6-character rooms keep working and old
frontends keep working; the new frontend creates 9-character codes, which the old database
constraint (exactly 6) would reject, so **apply the SQL first, then deploy the frontend**.

## What changes
- Room codes may be 6-10 characters (`A-Z0-9`); the client generates 9.
- `vote()`: at most 500 votes per person and 3000 per room (new votes only; changing an existing
  vote always works); venue snapshot cap 16000 -> 2000 bytes (real snapshots: median ~270 B, max 972 B).
- `add_person()`: at most 30 people per room (was 100).
- Create-room brake (120/min site-wide) unchanged.
- Errors the user sees: `Room is full (30 people max).`, `You have used up your votes in this room (500 max).`,
  `This room has reached its vote limit (3000 max).`, `Room codes are 6 to 10 letters and numbers.`

## Steps
1. Optional safety net: Supabase dashboard -> Database -> Backups, or export the three `meet_` tables.
2. SQL Editor -> paste `supabase/migration_003_limits_codes.sql` -> Run. It is idempotent and in one transaction.
3. Verify (SQL Editor, inside `begin; ... rollback;` so nothing is kept; the full list is in the comments at the
   bottom of the SQL file):
   - `select create_room('ABCDEFGHJ','t');` works; `select create_room('ABC12','t');` raises "Room codes are 6 to 10...".
   - `select count(*) from meet_rooms where char_length(code) = 6;` still equals the number of old rooms.
   - `select pg_get_constraintdef(oid) from pg_constraint where conrelid='public.meet_rooms'::regclass and contype='c';`
     shows `{6,10}` on `code`.
   - As anon over REST (anon key, public): `POST /rest/v1/rpc/get_room {"p_code":"ZZZZZZZZZ"}` -> `null`;
     a real old code still returns the room.
4. Deploy the frontend (merge `fix-backend` -> main). Create a room on the site: the code is 9 characters;
   open it on a second device; vote; check live sync.
5. Old tabs/old frontend: joining and playing in 6-char rooms keeps working; they just cannot create 9-char rooms
   (they never try to).

## Rollback
See the ROLLBACK block at the bottom of the SQL file. Rooms with 7-10 character codes must be deleted
(or the constraint left at 6-10) before the old constraint can be restored. Leaving 003 in place is harmless
to an old frontend.

## Also in this change (no database action)
- Live sync: if the Broadcast channel is not SUBSCRIBED (error, timed out, closed, or not joined within 10 s)
  the client reloads the room every 20 s until it is, and bursts of "changed" signals cause at most one reload
  per 800 ms.
- Data scripts: photos must be on the restaurant's own domain or a known image CDN (`PHOTO_CDNS` /
  `PHOTO_SHARED_HOSTS` in `scripts/build_extras.py`); `python3 -I scripts/photo_report.py [--list]` shows the
  before/after counts on committed data. `build_places.py` and `build_fun.py` refuse to write if the new run has
  < 70% of the previous run's unique places.
