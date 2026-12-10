-- Pintu NYC — migration 003: longer room codes + abuse limits.
--
-- 中文摘要：
--   1. 房间码允许 6–10 位（新房间由前端生成 9 位）；旧的 6 位房间照常工作。
--   2. vote()：同一个人最多 500 票、同一个房间最多 3000 票（只限制「新增」投票，
--      改已有的票不受限）；单条店铺快照上限从 16000 字节降到 2000 字节。
--   3. add_person()：每个房间最多 30 人（原来是 100）。
--   4. 保留建房刹车（每分钟全站 120 个）。错误信息都是给用户看的人话。
--   可重复运行（幂等）；不删数据；在 002a + 002b 之后运行。回滚见文件末尾。
--
-- Run: SQL Editor -> paste -> Run. Requires 002a (functions) to exist.
-- Existing data is NOT touched. The only table change is swapping the CHECK
-- constraint on meet_rooms.code from exactly 6 chars to 6-10 chars.
--
-- Errors raised (the client shows error.message as-is):
--   'Room is full (30 people max).'                              54000
--   'You have used up your votes in this room (500 max).'        54000
--   'This room has reached its vote limit (3000 max).'           54000
--   'Too many new rooms right now. Please try again in a minute.' 54000 (unchanged brake)
--   'Room codes are 6 to 10 letters and numbers.'                22023

begin;

do $$
begin
  if to_regprocedure('public.get_room(text)') is null
     or to_regprocedure('public.meet_check_size(jsonb, int, text)') is null then
    raise exception 'Run supabase/migration_002a_rpcs.sql first';
  end if;
end $$;

-- ------------------------------------------------------------------ 1. code constraint
-- Drop whatever CHECK currently constrains meet_rooms.code (schema.sql created
-- it unnamed: usually meet_rooms_code_check), then add the 6-10 version.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.meet_rooms'::regclass and contype = 'c'
      and conname <> 'meet_rooms_code_format'
      and pg_get_constraintdef(oid) ~ '\mcode\M'
      and pg_get_constraintdef(oid) ~ '\{6\}'
  loop
    execute format('alter table public.meet_rooms drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint
                 where conrelid = 'public.meet_rooms'::regclass and conname = 'meet_rooms_code_format') then
    alter table public.meet_rooms
      add constraint meet_rooms_code_format check (code ~ '^[A-Z0-9]{6,10}$');
  end if;
end $$;

-- Single source of truth for the code format inside the RPCs.
create or replace function public.meet_valid_code(p_code text)
returns boolean
language sql
immutable
set search_path = public
as $$ select p_code is not null and p_code ~ '^[A-Z0-9]{6,10}$' $$;

-- ------------------------------------------------------------------ 2. RPCs (replaced)

-- get_room: a malformed code simply finds nothing (null), like an unknown code.
create or replace function public.get_room(p_code text)
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'room',   row_to_json(r),
    'people', coalesce((select json_agg(p order by p.created_at, p.id)
                        from public.meet_people p where p.room_code = r.code), '[]'::json),
    'votes',  coalesce((select json_agg(v)
                        from public.meet_votes v where v.room_code = r.code), '[]'::json)
  )
  from public.meet_rooms r
  where r.code = p_code and public.meet_valid_code(p_code);
$$;

-- create_room: validates the format with a readable message. A taken code
-- still raises unique_violation (23505); the client retries with a new code.
-- The create brake (meet_rooms_create_brake trigger from 002a) is unchanged.
create or replace function public.create_room(p_code text, p_name text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare r public.meet_rooms;
begin
  if not public.meet_valid_code(p_code) then
    raise exception 'Room codes are 6 to 10 letters and numbers.' using errcode = '22023';
  end if;
  insert into public.meet_rooms (code, name) values (p_code, p_name) returning * into r;
  return row_to_json(r);
end $$;

-- add_person: 30 people per room (was 100).
create or replace function public.add_person(p_code text, p_id uuid, p_name text,
                                             p_origin jsonb default null, p_venmo text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare p public.meet_people;
begin
  if not exists (select 1 from public.meet_rooms where code = p_code) then
    raise exception 'Room not found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.meet_people where room_code = p_code) >= 30 then
    raise exception 'Room is full (30 people max).' using errcode = '54000';
  end if;
  perform public.meet_check_size(p_origin, 2000, 'origin');
  insert into public.meet_people (id, room_code, name, origin, venmo)
  values (p_id, p_code, p_name, nullif(p_origin, 'null'::jsonb), nullif(p_venmo, ''))
  returning * into p;
  return row_to_json(p);
end $$;

-- vote: caps apply only to NEW (person, venue) rows; flipping or re-sending an
-- existing vote always works. Snapshot cap 2000 bytes (real snapshots are
-- ~270 bytes median, 972 max over all 49,749 places in data/).
create or replace function public.vote(p_code text, p_person_id uuid, p_venue_id text,
                                       p_venue jsonb, p_vote int)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.meet_people where id = p_person_id and room_code = p_code) then
    raise exception 'Person not found in this room' using errcode = 'P0002';
  end if;
  if p_venue_id is null or char_length(p_venue_id) > 200 then
    raise exception 'bad venue id' using errcode = '22023';
  end if;
  perform public.meet_check_size(p_venue, 2000, 'venue');
  if not exists (select 1 from public.meet_votes
                 where person_id = p_person_id and venue_id = p_venue_id) then
    if (select count(*) from public.meet_votes where person_id = p_person_id) >= 500 then
      raise exception 'You have used up your votes in this room (500 max).' using errcode = '54000';
    end if;
    if (select count(*) from public.meet_votes where room_code = p_code) >= 3000 then
      raise exception 'This room has reached its vote limit (3000 max).' using errcode = '54000';
    end if;
  end if;
  insert into public.meet_votes (room_code, person_id, venue_id, venue, vote)
  values (p_code, p_person_id, p_venue_id, p_venue, p_vote)
  on conflict (person_id, venue_id)
  do update set venue = excluded.venue, vote = excluded.vote;
end $$;

-- ------------------------------------------------------------------ 3. execute grants (same as 002a)
revoke all on function public.meet_valid_code(text)                        from public, anon, authenticated;
revoke all on function public.get_room(text)                               from public, anon, authenticated;
revoke all on function public.create_room(text, text)                      from public, anon, authenticated;
revoke all on function public.add_person(text, uuid, text, jsonb, text)    from public, anon, authenticated;
revoke all on function public.vote(text, uuid, text, jsonb, int)           from public, anon, authenticated;

grant execute on function public.get_room(text)                            to anon;
grant execute on function public.create_room(text, text)                   to anon;
grant execute on function public.add_person(text, uuid, text, jsonb, text) to anon;
grant execute on function public.vote(text, uuid, text, jsonb, int)        to anon;
-- meet_valid_code is only called from inside the SECURITY DEFINER functions.

commit;

notify pgrst, 'reload schema';

-- ================================================================== SQL TEST PLAN
-- Run in the SQL Editor on a STAGING project, or in production inside
-- "begin; ... rollback;" so nothing is kept. (Direct calls as postgres bypass
-- grants; to test as the client, prefix with: set local role anon;)
--
-- A. Code format
--   select create_room('ABC234', 'old 6');            -- ok (6 chars)
--   select create_room('ABCDEFGHJ', 'new 9');         -- ok (9 chars)
--   select create_room('ABCDEFGHJKM', 'x');           -- ERROR 22023 "Room codes are 6 to 10 letters..." (11)
--   select create_room('ABC12', 'x');                 -- ERROR 22023 (5)
--   select create_room('abc234', 'x');                -- ERROR 22023 (lowercase)
--   select create_room('ABC234', 'dup');              -- ERROR 23505 (taken)
--   select get_room('ABCDEFGHJ') is not null;         -- true;  get_room('ZZZZZZZZZ') -> null
--   select pg_get_constraintdef(oid) from pg_constraint
--     where conrelid='public.meet_rooms'::regclass and contype='c';  -- only {6,10} on code
--   select count(*) from meet_rooms where code ~ '^[A-Z0-9]{6}$';    -- old rooms still there, unchanged
--
-- B. People cap (30)
--   do $$ begin for i in 1..30 loop
--     perform add_person('ABCDEFGHJ', gen_random_uuid(), 'p'||i); end loop; end $$;
--   select add_person('ABCDEFGHJ', gen_random_uuid(), 'p31');  -- ERROR "Room is full (30 people max)."
--
-- C. Vote caps (500 per person, 3000 per room, 2000-byte snapshot)
--   -- person cap: with one person id :pid in a room
--   do $$ begin for i in 1..500 loop
--     perform vote('ABCDEFGHJ', :'pid', 'v'||i, '{"name":"x"}', 1); end loop; end $$;
--   select vote('ABCDEFGHJ', :'pid', 'v501', '{"name":"x"}', 1);  -- ERROR "...used up your votes... (500 max)."
--   select vote('ABCDEFGHJ', :'pid', 'v1',   '{"name":"x"}', -1);  -- ok: updating an existing vote is allowed
--   -- room cap: 6 people x 500 votes = 3000, then the 7th person's first vote errors with "...vote limit (3000 max)."
--   -- snapshot cap:
--   select vote('ABCDEFGHJ', :'pid', 'big', jsonb_build_object('x', repeat('a', 3000)), 1);  -- ERROR "venue is too large"
--   select vote('ABCDEFGHJ', :'pid', 'ok2', jsonb_build_object('x', repeat('a', 1500)), 1);  -- ok (< 2000)
--
-- D. Brake unchanged: 121 create_room calls inside one minute -> the 121st raises "Too many new rooms right now."
--
-- E. Grants (anon can call, nobody else):
--   select has_function_privilege('anon', 'public.vote(text,uuid,text,jsonb,int)', 'execute');   -- true
--   select has_function_privilege('anon', 'public.meet_valid_code(text)', 'execute');            -- false
--   select has_function_privilege('public', 'public.vote(text,uuid,text,jsonb,int)', 'execute'); -- false
--
-- ================================================================== ROLLBACK (back to 002a behaviour)
-- Only roll back the function bodies if you also want 16000-byte snapshots /
-- 100 people. Rolling back the constraint FAILS if any 7-10 char room exists;
-- delete those rooms first (delete from meet_rooms where char_length(code) > 6;).
--
-- begin;
-- delete from public.meet_rooms where char_length(code) > 6;   -- only if rooms with new codes exist
-- alter table public.meet_rooms drop constraint if exists meet_rooms_code_format;
-- alter table public.meet_rooms add constraint meet_rooms_code_check check (code ~ '^[A-Z0-9]{6}$');
-- -- then re-run, from migration_002a_rpcs.sql, the "create or replace function" blocks for
-- -- get_room, create_room, add_person and vote (section 3), and its section 5 grants for them.
-- drop function if exists public.meet_valid_code(text);
-- commit;
-- notify pgrst, 'reload schema';
