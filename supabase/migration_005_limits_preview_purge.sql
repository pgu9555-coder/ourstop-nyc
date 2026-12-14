-- Pintu NYC — migration 005: per-IP rate limits on the write RPCs, a room preview RPC
-- for /r/CODE links, and an idle-room purge entry point. Run after 002a, 002b, 003 and 004.
--
-- What changes:
--   1. Rate limits (meet_rate_hit, per visitor IP and minute) on the write RPCs:
--      vote 120, unvote 120, update_room 60, update_person 60, remove_person 30,
--      ledger_add / ledger_update / ledger_remove 60 each.
--      Each function body is otherwise copied exactly from its current definition.
--      remove_person was a SQL function; it is now PL/pgSQL so it can hold the check.
--   2. room_preview(p_code) -> {"name", "host", "count"} or null. api/r.js uses it for
--      /r/CODE previews instead of get_room, so no people, origins or Venmo handles
--      leave the database for a preview. Limit: 1200 per minute (all previews come
--      from Vercel's egress IP).
--   3. purge_idle_rooms() -> int. Deletes up to 200 rooms untouched for 90 days and
--      returns how many it deleted. A GitHub Action calls it daily. Limit: 10 per minute.
--      create_room still purges too (50 per call), unchanged.
--
-- Safe to re-run (idempotent), one transaction. How to run, rollback and checks:
-- supabase/MIGRATION_005.md.
--
-- How to run: Supabase dashboard -> SQL Editor -> New query -> paste this file -> Run.

begin;

-- ------------------------------------------------------------------ 0. precondition check

do $$
begin
  if to_regprocedure('public.meet_rate_hit(text, int)') is null
     or to_regprocedure('public.meet_ledger_apply(text, text, text, jsonb)') is null
     or to_regprocedure('public.update_person(text, uuid, jsonb)') is null
     or to_regprocedure('public.get_room(text)') is null then
    raise exception 'Run migrations 002a, 002b, 003 and 004 first';
  end if;
end $$;

-- ------------------------------------------------------------------ 1. write RPCs: rate limits

-- update_room: from 002a (no later change), plus the rate line.
create or replace function public.update_room(p_code text, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.meet_rate_hit('update_room', 60);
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

-- update_person: from 004 (rsvp included), plus the rate line.
create or replace function public.update_person(p_code text, p_id uuid, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rsvp text;
begin
  perform public.meet_rate_hit('update_person', 60);
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'patch must be an object' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p_patch) k
             where k not in ('name', 'origin', 'venmo', 'rsvp')) then
    raise exception 'unknown person field' using errcode = '22023';
  end if;
  v_rsvp := nullif(p_patch ->> 'rsvp', '');
  if p_patch ? 'rsvp' and v_rsvp is not null and v_rsvp not in ('in', 'maybe', 'out') then
    raise exception 'RSVP must be in, maybe or out.' using errcode = '22023';
  end if;
  perform public.meet_check_size(p_patch -> 'origin', 2000, 'origin');

  update public.meet_people set
    name   = case when p_patch ? 'name'   then p_patch ->> 'name' else name end,
    origin = case when p_patch ? 'origin' then nullif(p_patch -> 'origin', 'null'::jsonb) else origin end,
    venmo  = case when p_patch ? 'venmo'  then nullif(p_patch ->> 'venmo', '') else venmo end,
    rsvp   = case when p_patch ? 'rsvp'   then v_rsvp else rsvp end
  where id = p_id and room_code = p_code;
  if not found then
    raise exception 'Person not found in this room' using errcode = 'P0002';
  end if;
end $$;

-- remove_person: was a SQL function in 002a; PL/pgSQL now so it can count the call.
-- Same behaviour: removing someone who is already gone is not an error.
create or replace function public.remove_person(p_code text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.meet_rate_hit('remove_person', 30);
  delete from public.meet_people where id = p_id and room_code = p_code;
end $$;

-- vote: from 003 (the current definition), plus the rate line.
create or replace function public.vote(p_code text, p_person_id uuid, p_venue_id text,
                                       p_venue jsonb, p_vote int)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.meet_rate_hit('vote', 120);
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

-- unvote: from 002a, plus the rate line.
create or replace function public.unvote(p_code text, p_person_id uuid, p_venue_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.meet_rate_hit('unvote', 120);
  if not exists (select 1 from public.meet_people where id = p_person_id and room_code = p_code) then
    raise exception 'Person not found in this room' using errcode = 'P0002';
  end if;
  delete from public.meet_votes
   where room_code = p_code and person_id = p_person_id and venue_id = p_venue_id;
end $$;

-- Ledger wrappers: from 004, plus the rate line. meet_ledger_apply is unchanged.
create or replace function public.ledger_add(p_code text, p_expense jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.meet_rate_hit('ledger_add', 60);
  if p_expense is null or jsonb_typeof(p_expense) <> 'object' then
    raise exception 'expense must be an object' using errcode = '22023';
  end if;
  perform public.meet_ledger_apply(p_code, 'add', p_expense ->> 'id', p_expense);
end $$;

create or replace function public.ledger_update(p_code text, p_expense_id text, p_expense jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.meet_rate_hit('ledger_update', 60);
  perform public.meet_ledger_apply(p_code, 'update', p_expense_id, p_expense);
end $$;

create or replace function public.ledger_remove(p_code text, p_expense_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.meet_rate_hit('ledger_remove', 60);
  perform public.meet_ledger_apply(p_code, 'remove', p_expense_id, null);
end $$;

-- ------------------------------------------------------------------ 2. room preview

-- Only what a /r/CODE link shows: room name, first word of the first person's name, and
-- the headcount. Nothing else is returned (no origins, no Venmo handles, no admin hash).
-- Returns null for a malformed or unknown code. VOLATILE because it writes the rate counter.
create or replace function public.room_preview(p_code text)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_out json;
begin
  perform public.meet_rate_hit('room_preview', 1200);
  if not public.meet_valid_code(p_code) then
    return null;
  end if;
  select json_build_object(
    'name',  r.name,
    'host',  coalesce((select (regexp_split_to_array(btrim(p.name), '\s+'))[1]
                       from public.meet_people p where p.room_code = r.code
                       order by p.created_at, p.id limit 1), ''),
    'count', (select count(*) from public.meet_people p where p.room_code = r.code)
  ) into v_out
  from public.meet_rooms r
  where r.code = p_code;
  return v_out;
end $$;

-- ------------------------------------------------------------------ 3. idle purge entry point

-- Deletes up to 200 rooms untouched for 90 days (their people and votes cascade) and
-- returns how many were deleted. Harmless to call from anon: it only removes long-idle rooms.
create or replace function public.purge_idle_rooms()
returns int
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  perform public.meet_rate_hit('purge', 10);
  delete from public.meet_rooms
  where code in (select code from public.meet_rooms
                 where updated_at < now() - interval '90 days'
                 limit 200);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ------------------------------------------------------------------ 4. execute grants
-- Same pattern as 004: revoke from everyone, then grant only to anon.

revoke all on function public.update_room(text, jsonb)                           from public, anon, authenticated;
revoke all on function public.update_person(text, uuid, jsonb)                   from public, anon, authenticated;
revoke all on function public.remove_person(text, uuid)                          from public, anon, authenticated;
revoke all on function public.vote(text, uuid, text, jsonb, int)                 from public, anon, authenticated;
revoke all on function public.unvote(text, uuid, text)                           from public, anon, authenticated;
revoke all on function public.ledger_add(text, jsonb)                            from public, anon, authenticated;
revoke all on function public.ledger_update(text, text, jsonb)                   from public, anon, authenticated;
revoke all on function public.ledger_remove(text, text)                          from public, anon, authenticated;
revoke all on function public.room_preview(text)                                 from public, anon, authenticated;
revoke all on function public.purge_idle_rooms()                                 from public, anon, authenticated;

grant execute on function public.update_room(text, jsonb)                        to anon;
grant execute on function public.update_person(text, uuid, jsonb)               to anon;
grant execute on function public.remove_person(text, uuid)                       to anon;
grant execute on function public.vote(text, uuid, text, jsonb, int)              to anon;
grant execute on function public.unvote(text, uuid, text)                       to anon;
grant execute on function public.ledger_add(text, jsonb)                         to anon;
grant execute on function public.ledger_update(text, text, jsonb)                to anon;
grant execute on function public.ledger_remove(text, text)                       to anon;
grant execute on function public.room_preview(text)                              to anon;
grant execute on function public.purge_idle_rooms()                              to anon;

commit;

notify pgrst, 'reload schema';
