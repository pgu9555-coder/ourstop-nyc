-- Pintu NYC — migration 002: lock down room data.
--
-- 中文摘要：
--   1. 收回 anon / authenticated 对三张表的全部直接读写权限，删掉 using (true) 的开放策略，
--      RLS 保持开启且不留任何策略（= 表对前端完全不可见）。
--   2. 前端改为只能调用下面的 security definer 函数，每个函数都必须带房间码，
--      并校验「这个人属于这个房间」。没有房间码就什么都读不到、改不了。
--   3. 实时同步改用 Realtime Broadcast：三张表任何改动都会向频道 room:<房间码>
--      发一个空的 "changed" 信号（不带任何数据），前端收到后再用房间码调用 get_room 重新读取。
--   4. 本文件可以重复运行（幂等）。回滚方法见 supabase/LOCKDOWN_STEPS.md。
--
-- How to run: Supabase dashboard -> SQL Editor -> New query -> paste this file -> Run.
-- Requires supabase/schema.sql to have been run first (tables must exist).
-- Safe to re-run.
--
-- Realtime note: the triggers below send PUBLIC broadcast messages
-- (realtime.send(..., private => false)). In Dashboard -> Realtime -> Settings,
-- "Allow public access" must stay ON (it is on by default). We do not use
-- private channels, so no policies on realtime.messages are needed. The
-- message body is always '{}': someone who guesses a topic learns only that
-- "something changed", never any data; reading still requires the code via
-- get_room(). If you ever turn "Allow public access" OFF, these signals stop
-- arriving and the app falls back to showing changes on the next reload.

begin;

-- ------------------------------------------------------------------ 1. lock tables

alter table public.meet_rooms  enable row level security;
alter table public.meet_people enable row level security;
alter table public.meet_votes  enable row level security;

drop policy if exists "meet_rooms open"  on public.meet_rooms;
drop policy if exists "meet_people open" on public.meet_people;
drop policy if exists "meet_votes open"  on public.meet_votes;
-- RLS stays enabled with NO policies: even if a grant comes back by accident,
-- anon/authenticated see zero rows.

revoke all on table public.meet_rooms, public.meet_people, public.meet_votes
  from anon, authenticated, public;

-- Stop postgres_changes for these tables (the client now listens to broadcast).
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['meet_rooms', 'meet_people', 'meet_votes'] loop
      if exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime drop table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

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
revoke all on function public.get_room(text)                               from public, anon, authenticated;
revoke all on function public.create_room(text, text)                      from public, anon, authenticated;
revoke all on function public.update_room(text, jsonb)                     from public, anon, authenticated;
revoke all on function public.add_person(text, uuid, text, jsonb, text)    from public, anon, authenticated;
revoke all on function public.update_person(text, uuid, jsonb)             from public, anon, authenticated;
revoke all on function public.remove_person(text, uuid)                    from public, anon, authenticated;
revoke all on function public.vote(text, uuid, text, jsonb, int)           from public, anon, authenticated;

grant execute on function public.get_room(text)                            to anon;
grant execute on function public.create_room(text, text)                   to anon;
grant execute on function public.update_room(text, jsonb)                  to anon;
grant execute on function public.add_person(text, uuid, text, jsonb, text) to anon;
grant execute on function public.update_person(text, uuid, jsonb)          to anon;
grant execute on function public.remove_person(text, uuid)                 to anon;
grant execute on function public.vote(text, uuid, text, jsonb, int)        to anon;

commit;

-- Ask PostgREST to pick up the new functions right away.
notify pgrst, 'reload schema';
