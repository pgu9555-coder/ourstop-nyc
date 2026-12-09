-- Pintu NYC — migration 002a: room-code RPCs and the realtime signal (ADD ONLY).
--
-- 中文摘要：
--   这是零停机方案的第一步，只「加」不「减」：
--   1. 新增必须带房间码的 security definer 函数 get_room / create_room /
--      update_room / add_person / update_person / remove_person / vote / unvote，并授权 anon 调用。
--   2. 新增触发器：三张表任何改动都向频道 room:<房间码> 广播一个空的 "changed" 信号。
--   3. meet_rooms 加 updated_at 列（自动维护），以及「全站每分钟最多新建 120 个房间」的粗限流。
--   这个文件【不】收回任何表权限、【不】删开放策略、【不】改 publication，
--   所以跑完以后旧前端照常工作，新前端也能工作。收紧权限在 migration_002b_lockdown.sql。
--   可以重复运行（幂等）。步骤和回滚见 supabase/LOCKDOWN_STEPS.md。
--
-- How to run: Supabase dashboard -> SQL Editor -> New query -> paste this file -> Run.
-- Requires supabase/schema.sql to have been run first (tables must exist).
-- Safe to re-run. Coexists with the old open "using (true)" policies, the
-- table grants and the supabase_realtime publication, so the frontend that
-- is deployed right now keeps working after this runs.
--
-- Preconditions:
--   * Realtime -> Settings -> "Allow public access" ON (the default). The
--     triggers send PUBLIC broadcast messages (realtime.send(..., private =>
--     false)); no policies on realtime.messages are needed. The body is always
--     '{}': someone who guesses a topic learns only that "something changed",
--     never any data; reading still needs the code via get_room().
--   * realtime.send(jsonb, text, text, boolean) exists (all current Supabase
--     projects). Section 0 prints a WARNING if it is missing; the app then
--     still works, but changes only show up on reload / reconnect.

begin;

-- ------------------------------------------------------------------ 0. precondition check

do $$
begin
  if to_regprocedure('realtime.send(jsonb, text, text, boolean)') is null then
    raise warning 'realtime.send(jsonb, text, text, boolean) not found: live "changed" signals will not be sent';
  end if;
end $$;

-- ------------------------------------------------------------------ 1. updated_at + abuse brake

alter table public.meet_rooms add column if not exists updated_at timestamptz not null default now();
create index if not exists meet_rooms_created_idx on public.meet_rooms(created_at);
create index if not exists meet_rooms_updated_idx on public.meet_rooms(updated_at);

-- Any update of a room row bumps updated_at.
create or replace function public.meet_rooms_set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists meet_rooms_updated_at on public.meet_rooms;
create trigger meet_rooms_updated_at before update on public.meet_rooms
  for each row execute function public.meet_rooms_set_updated_at();

-- Joining, editing a person or voting also counts as activity on the room.
-- At most one bump per room per hour, so voting does not rewrite the room
-- row (and re-broadcast) every time. Deletes are not tracked.
create or replace function public.meet_touch_room()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.meet_rooms set updated_at = now()
  where code = new.room_code and updated_at < now() - interval '1 hour';
  return null;  -- AFTER trigger: return value is ignored
end $$;

drop trigger if exists meet_people_touch on public.meet_people;
drop trigger if exists meet_votes_touch  on public.meet_votes;
create trigger meet_people_touch after insert or update on public.meet_people
  for each row execute function public.meet_touch_room();
create trigger meet_votes_touch  after insert or update on public.meet_votes
  for each row execute function public.meet_touch_room();

-- Coarse abuse brake: at most 120 new rooms per minute across the WHOLE site.
-- RPCs never see the caller's IP, so this is not per-user rate limiting; it
-- only stops a script from filling the database through the public key. A
-- burst from one abuser blocks everyone's room creation for up to a minute;
-- that is the accepted trade-off. It is a BEFORE INSERT trigger rather than a
-- check inside create_room so it also covers direct inserts by the old
-- frontend while the open policies still exist. The count is approximate
-- under concurrency, which is fine for a brake. The client shows the message.
create or replace function public.meet_rooms_create_brake()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.meet_rooms
      where created_at > now() - interval '1 minute') >= 120 then
    raise exception 'Too many new rooms right now. Please try again in a minute.'
      using errcode = '54000';
  end if;
  return new;
end $$;

drop trigger if exists meet_rooms_create_brake on public.meet_rooms;
create trigger meet_rooms_create_brake before insert on public.meet_rooms
  for each row execute function public.meet_rooms_create_brake();

-- Optional cleanup: delete rooms untouched for 90 days (their people and
-- votes cascade). Commented out because pg_cron may not be enabled on the
-- project, and "select cron.schedule" would then fail the whole migration.
-- To enable: Dashboard -> Database -> Extensions -> search "pg_cron" ->
-- Enable (or run: create extension if not exists pg_cron;). Then run the
-- statement below ON ITS OWN in the SQL Editor (outside this file).
-- Check:  select * from cron.job;
-- Stop:   select cron.unschedule('pintu-delete-stale-rooms');
--
-- select cron.schedule(
--   'pintu-delete-stale-rooms',
--   '17 4 * * *',   -- daily at 04:17 UTC
--   $cron$ delete from public.meet_rooms where updated_at < now() - interval '90 days' $cron$
-- );

-- ------------------------------------------------------------------ 2. size caps
-- pg_column_size is the stored size in bytes. Caps are generous for real use
-- and stop someone from filling the database through the public key.

create or replace function public.meet_check_size(p_value jsonb, p_max int, p_what text)
returns void
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_value is not null and pg_column_size(p_value) > p_max then
    raise exception '% is too large', p_what using errcode = '22001';
  end if;
end $$;

-- ------------------------------------------------------------------ 3. RPC functions
-- Every function is SECURITY DEFINER (runs as the owner, bypassing RLS) and
-- requires the room code. Unknown code => null result or an error, never data.

-- Whole room: {room, people, votes}, or null if the code does not exist.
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
  where r.code = p_code;
$$;

-- New room; returns the row as json. A taken code raises unique_violation
-- (SQLSTATE 23505) and the client retries with a new code.
create or replace function public.create_room(p_code text, p_name text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare r public.meet_rooms;
begin
  insert into public.meet_rooms (code, name) values (p_code, p_name) returning * into r;
  return row_to_json(r);
end $$;

-- Patch a room. Only keys present in p_patch change (a key set to null clears
-- that field). Allowed keys: name, meet, meet_time, bill (bill holds the ledger).
create or replace function public.update_room(p_code text, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'patch must be an object' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p_patch) k
             where k not in ('name', 'meet', 'meet_time', 'bill')) then
    raise exception 'unknown room field' using errcode = '22023';
  end if;
  perform public.meet_check_size(p_patch -> 'meet', 4000, 'meet');
  perform public.meet_check_size(p_patch -> 'meet_time', 1000, 'meet_time');
  perform public.meet_check_size(p_patch -> 'bill', 200000, 'bill');

  update public.meet_rooms set
    name      = case when p_patch ? 'name'      then p_patch ->> 'name' else name end,
    meet      = case when p_patch ? 'meet'      then nullif(p_patch -> 'meet', 'null'::jsonb) else meet end,
    meet_time = case when p_patch ? 'meet_time' then nullif(p_patch -> 'meet_time', 'null'::jsonb) else meet_time end,
    bill      = case when p_patch ? 'bill'      then nullif(p_patch -> 'bill', 'null'::jsonb) else bill end
  where code = p_code;
  if not found then
    raise exception 'Room not found' using errcode = 'P0002';
  end if;
end $$;

-- Add a person to the room with this code; returns the row as json.
-- The client picks the uuid (so it can remember "this is me").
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
  if (select count(*) from public.meet_people where room_code = p_code) >= 100 then
    raise exception 'Room is full' using errcode = '54000';
  end if;
  perform public.meet_check_size(p_origin, 2000, 'origin');
  insert into public.meet_people (id, room_code, name, origin, venmo)
  values (p_id, p_code, p_name, nullif(p_origin, 'null'::jsonb), nullif(p_venmo, ''))
  returning * into p;
  return row_to_json(p);
end $$;

-- Patch a person, only if they belong to the room with this code.
-- Allowed keys: name, origin, venmo.
create or replace function public.update_person(p_code text, p_id uuid, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'patch must be an object' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p_patch) k
             where k not in ('name', 'origin', 'venmo')) then
    raise exception 'unknown person field' using errcode = '22023';
  end if;
  perform public.meet_check_size(p_patch -> 'origin', 2000, 'origin');

  update public.meet_people set
    name   = case when p_patch ? 'name'   then p_patch ->> 'name' else name end,
    origin = case when p_patch ? 'origin' then nullif(p_patch -> 'origin', 'null'::jsonb) else origin end,
    venmo  = case when p_patch ? 'venmo'  then nullif(p_patch ->> 'venmo', '') else venmo end
  where id = p_id and room_code = p_code;
  if not found then
    raise exception 'Person not found in this room' using errcode = 'P0002';
  end if;
end $$;

-- Remove a person (their votes cascade), only if they belong to this room.
-- Removing someone who is already gone is not an error (matches old behaviour).
create or replace function public.remove_person(p_code text, p_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.meet_people where id = p_id and room_code = p_code;
$$;

-- Upsert one vote (+1 / -1) on a venue, only for a person in this room.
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
  perform public.meet_check_size(p_venue, 16000, 'venue');
  insert into public.meet_votes (room_code, person_id, venue_id, venue, vote)
  values (p_code, p_person_id, p_venue_id, p_venue, p_vote)
  on conflict (person_id, venue_id)
  do update set venue = excluded.venue, vote = excluded.vote;
end $$;

-- Take one vote back (Undo), only for a person in this room. Deleting a vote
-- that is already gone is not an error. No room touch is needed: the
-- meet_votes_notify trigger below fires on DELETE and broadcasts "changed".
create or replace function public.unvote(p_code text, p_person_id uuid, p_venue_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.meet_people where id = p_person_id and room_code = p_code) then
    raise exception 'Person not found in this room' using errcode = 'P0002';
  end if;
  delete from public.meet_votes
   where room_code = p_code and person_id = p_person_id and venue_id = p_venue_id;
end $$;

-- ------------------------------------------------------------------ 4. realtime signal
-- After any change, broadcast an empty "changed" event on topic room:<code>.
-- No row data is sent. A Realtime error never blocks the write.

create or replace function public.meet_notify_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  if tg_table_name = 'meet_rooms' then
    v_code := case when tg_op = 'DELETE' then old.code else new.code end;
  else
    v_code := case when tg_op = 'DELETE' then old.room_code else new.room_code end;
  end if;
  begin
    perform realtime.send('{}'::jsonb, 'changed', 'room:' || v_code, false);
  exception when others then
    raise warning 'meet_notify_change: realtime.send failed: %', sqlerrm;
  end;
  return null;  -- AFTER trigger: return value is ignored
end $$;

drop trigger if exists meet_rooms_notify  on public.meet_rooms;
drop trigger if exists meet_people_notify on public.meet_people;
drop trigger if exists meet_votes_notify  on public.meet_votes;

create trigger meet_rooms_notify  after insert or update or delete on public.meet_rooms
  for each row execute function public.meet_notify_change();
create trigger meet_people_notify after insert or update or delete on public.meet_people
  for each row execute function public.meet_notify_change();
create trigger meet_votes_notify  after insert or update or delete on public.meet_votes
  for each row execute function public.meet_notify_change();

-- ------------------------------------------------------------------ 5. execute grants
-- New functions are executable by PUBLIC by default (and Supabase also grants
-- anon/authenticated/service_role). Only anon may call the RPCs; nobody calls
-- the helper or the trigger function directly.

revoke all on function public.meet_check_size(jsonb, int, text)            from public, anon, authenticated;
revoke all on function public.meet_notify_change()                         from public, anon, authenticated;
revoke all on function public.meet_rooms_set_updated_at()                  from public, anon, authenticated;
revoke all on function public.meet_touch_room()                            from public, anon, authenticated;
revoke all on function public.meet_rooms_create_brake()                    from public, anon, authenticated;
revoke all on function public.get_room(text)                               from public, anon, authenticated;
revoke all on function public.create_room(text, text)                      from public, anon, authenticated;
revoke all on function public.update_room(text, jsonb)                     from public, anon, authenticated;
revoke all on function public.add_person(text, uuid, text, jsonb, text)    from public, anon, authenticated;
revoke all on function public.update_person(text, uuid, jsonb)             from public, anon, authenticated;
revoke all on function public.remove_person(text, uuid)                    from public, anon, authenticated;
revoke all on function public.vote(text, uuid, text, jsonb, int)           from public, anon, authenticated;
revoke all on function public.unvote(text, uuid, text)                    from public, anon, authenticated;

grant execute on function public.get_room(text)                            to anon;
grant execute on function public.create_room(text, text)                   to anon;
grant execute on function public.update_room(text, jsonb)                  to anon;
grant execute on function public.add_person(text, uuid, text, jsonb, text) to anon;
grant execute on function public.update_person(text, uuid, jsonb)          to anon;
grant execute on function public.remove_person(text, uuid)                 to anon;
grant execute on function public.vote(text, uuid, text, jsonb, int)        to anon;
grant execute on function public.unvote(text, uuid, text)                 to anon;

commit;

-- Ask PostgREST to pick up the new functions right away.
notify pgrst, 'reload schema';
