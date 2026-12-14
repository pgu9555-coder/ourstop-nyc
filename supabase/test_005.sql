-- Tests for migration 005. Run on a LOCAL throwaway database only, after
-- test_004_prelude.sql, schema.sql, 002a, 002b, 003, 004 and 005 (run twice).
-- supabase/test_005_local.sh does all of that and prints PASS/FAIL per check.
--
-- Anon-facing calls go through pgtest.run() (SET ROLE anon, then 'OK <value>' or
-- 'ERR <sqlstate> <message>'). pgtest.burst() makes n calls inside ONE function call, so
-- they share one transaction and one now(): the whole burst lands in the same rate-limit
-- minute. Each burst uses its own fake IP so the buckets do not overlap.

create schema if not exists pgtest;
create table if not exists pgtest.results (seq serial, name text not null, ok boolean not null, detail text);

create or replace function pgtest.ip(p text) returns void
language plpgsql as $$
begin
  perform set_config('request.headers', json_build_object('cf-connecting-ip', p)::text, false);
end $$;

create or replace function pgtest.run(p_role text, p_expr text) returns text
language plpgsql as $$
declare v text;
begin
  execute format('set role %I', p_role);
  begin
    execute format('select (%s)::text', p_expr) into v;
  exception when others then
    reset role;
    return 'ERR ' || sqlstate || ' ' || sqlerrm;
  end;
  reset role;
  return 'OK ' || coalesce(v, '<null>');
end $$;

-- Makes p_n calls of p_expr as p_role from p_ip; '#' in p_expr becomes the call number.
-- Returns 'ok=<accepted>;last=<result of the final call>'.
create or replace function pgtest.burst(p_ip text, p_role text, p_n int, p_expr text) returns text
language plpgsql as $$
declare
  r text;
  n_ok int := 0;
begin
  perform pgtest.ip(p_ip);
  for i in 1..p_n loop
    r := pgtest.run(p_role, replace(p_expr, '#', i::text));
    if r like 'OK%' then n_ok := n_ok + 1; end if;
  end loop;
  return 'ok=' || n_ok || ';last=' || r;
end $$;

create or replace function pgtest.expect(p_name text, p_got text, p_like text) returns void
language plpgsql as $$
begin
  insert into pgtest.results (name, ok, detail)
  values (p_name, coalesce(p_got like p_like, false), p_got);
end $$;

-- ================================================================== setup (superuser)

insert into public.meet_rooms (code, name) values ('RATE01', 'rate room');
insert into public.meet_people (id, room_code, name, created_at)
  values ('55555555-5555-5555-5555-555555555555', 'RATE01', 'Rae', now() - interval '1 day');
insert into public.meet_rooms (code, name) values ('RATE02', 'rate room two');
insert into public.meet_rooms (code, name) values ('RATE03', 'ledger rate room');
insert into public.meet_rooms (code, name) values ('RATE04', 'ledger add rate room');
insert into public.meet_rooms (code, name) values ('RATE05', 'ledger remove rate room');

-- ================================================================== A. schema and grants

select pgtest.expect('A1 room_preview is callable by anon',
  has_function_privilege('anon', 'public.room_preview(text)', 'execute')::text, 'true');
select pgtest.expect('A2 purge_idle_rooms is callable by anon',
  has_function_privilege('anon', 'public.purge_idle_rooms()', 'execute')::text, 'true');
select pgtest.expect('A3 authenticated cannot call room_preview',
  has_function_privilege('authenticated', 'public.room_preview(text)', 'execute')::text, 'false');
select pgtest.expect('A4 authenticated cannot call purge_idle_rooms',
  has_function_privilege('authenticated', 'public.purge_idle_rooms()', 'execute')::text, 'false');
select pgtest.expect('A5 anon still can call vote (grant kept)',
  has_function_privilege('anon', 'public.vote(text, uuid, text, jsonb, int)', 'execute')::text, 'true');
select pgtest.expect('A6 authenticated cannot call update_room',
  has_function_privilege('authenticated', 'public.update_room(text, jsonb)', 'execute')::text, 'false');
select pgtest.expect('A7 anon cannot select meet_rooms directly',
  pgtest.run('anon', '(select count(*) from public.meet_rooms)'), 'ERR 42501%');
select pgtest.expect('A8 anon cannot select meet_people directly',
  pgtest.run('anon', '(select count(*) from public.meet_people)'), 'ERR 42501%');
select pgtest.expect('A9 room_preview is VOLATILE (it writes the rate counter)',
  (select provolatile::text from pg_proc where oid = 'public.room_preview(text)'::regprocedure), 'v');
select pgtest.expect('A10 all 8 write RPCs (and remove_person) call meet_rate_hit',
  (select count(*) from pg_proc
   where pronamespace = 'public'::regnamespace
     and proname in ('vote', 'unvote', 'update_room', 'update_person', 'remove_person',
                     'ledger_add', 'ledger_update', 'ledger_remove')
     and prosrc like '%meet_rate_hit%')::text, '8');

-- ================================================================== B. write RPC rate limits
-- Each: the first N calls from one IP in one minute are accepted, call N+1 is rate_limited.

select pgtest.expect('B1 vote: 300 accepted, the 301st from one IP is rate_limited',
  pgtest.burst('203.0.113.1', 'anon', 301,
    $q$public.vote('RATE01', '55555555-5555-5555-5555-555555555555'::uuid, 'venue-#', '{"name":"V"}'::jsonb, 1)$q$),
  'ok=300;last=ERR P0001 rate_limited%');

select pgtest.expect('B2 update_room: 60 accepted, the 61st is rate_limited',
  pgtest.burst('203.0.113.2', 'anon', 61,
    $q$public.update_room('RATE02', '{"name":"n#"}'::jsonb)$q$),
  'ok=60;last=ERR P0001 rate_limited%');

select pgtest.expect('B3 update_person: 60 accepted, the 61st is rate_limited',
  pgtest.burst('203.0.113.3', 'anon', 61,
    $q$public.update_person('RATE01', '55555555-5555-5555-5555-555555555555', '{"name":"Rae #"}'::jsonb)$q$),
  'ok=60;last=ERR P0001 rate_limited%');

select pgtest.expect('B4 remove_person: 30 accepted, the 31st is rate_limited',
  pgtest.burst('203.0.113.4', 'anon', 31,
    $q$public.remove_person('RATE01', gen_random_uuid())$q$),
  'ok=30;last=ERR P0001 rate_limited%');

select pgtest.expect('B5 ledger_add: 60 accepted, the 61st is rate_limited',
  pgtest.burst('203.0.113.5', 'anon', 61,
    $q$public.ledger_add('RATE04', '{"id":"l#","title":"t","cents":100,"payerId":"p","among":["p"],"taxTip":false,"tipPct":20}'::jsonb)$q$),
  'ok=60;last=ERR P0001 rate_limited%');

select pgtest.expect('B6 setup: one expense x1 in RATE03 (from a fresh IP)',
  pgtest.burst('203.0.113.9', 'anon', 1,
    $q$public.ledger_add('RATE03', '{"id":"x1","title":"t","cents":100,"payerId":"p","among":["p"],"taxTip":false,"tipPct":20}'::jsonb)$q$),
  'ok=1;last=OK%');
select pgtest.expect('B7 ledger_update: 60 accepted, the 61st is rate_limited',
  pgtest.burst('203.0.113.6', 'anon', 61,
    $q$public.ledger_update('RATE03', 'x1', '{"id":"x1","title":"t#","cents":100,"payerId":"p","among":["p"],"taxTip":false,"tipPct":20}'::jsonb)$q$),
  'ok=60;last=ERR P0001 rate_limited%');

select pgtest.expect('B8 ledger_remove: 60 accepted, the 61st is rate_limited',
  pgtest.burst('203.0.113.7', 'anon', 61,
    $q$public.ledger_remove('RATE05', 'gone#')$q$),
  'ok=60;last=ERR P0001 rate_limited%');

select pgtest.expect('B9 a different IP is not limited by the first one',
  pgtest.burst('203.0.113.99', 'anon', 1,
    $q$public.unvote('RATE01', '55555555-5555-5555-5555-555555555555'::uuid, 'venue-#')$q$),
  'ok=1;last=OK%');

-- ================================================================== C. room_preview

do $$
begin
  perform pgtest.ip('203.0.113.20');
  insert into public.meet_rooms (code, name) values ('PRV001', 'Dinner club');
  insert into public.meet_people (id, room_code, name, origin, venmo, created_at) values
    ('77777777-7777-7777-7777-777777777777', 'PRV001', '  Alex  Kim ',
     '{"name":"SECRETORIGIN","lat":40.7,"lon":-73.9}'::jsonb, 'SECRETVENMO', now() - interval '2 days'),
    ('88888888-8888-8888-8888-888888888888', 'PRV001', 'Bo Lee', null, null, now() - interval '1 day');
  insert into public.meet_rooms (code, name) values ('PRV002', 'Empty room');
end $$;

select pgtest.expect('C1 room_preview returns exactly name, host (first word) and count',
  pgtest.run('anon', $q$(public.room_preview('PRV001')::jsonb = '{"name":"Dinner club","host":"Alex","count":2}'::jsonb)$q$),
  'OK true');
select pgtest.expect('C2 room_preview output contains no origin or venmo data',
  pgtest.run('anon', $q$(public.room_preview('PRV001')::text not like '%SECRET%')$q$),
  'OK true');
select pgtest.expect('C3 room_preview of a room with nobody in it: host empty, count 0',
  pgtest.run('anon', $q$(public.room_preview('PRV002')::jsonb = '{"name":"Empty room","host":"","count":0}'::jsonb)$q$),
  'OK true');
select pgtest.expect('C4 room_preview of an unknown code is null',
  pgtest.run('anon', $q$public.room_preview('NOPE01')$q$), 'OK <null>');
select pgtest.expect('C5 room_preview of a malformed code is null',
  pgtest.run('anon', $q$public.room_preview('bad-code!')$q$), 'OK <null>');
select pgtest.expect('C6 room_preview: 1200 accepted per minute, the 1201st is rate_limited',
  pgtest.burst('203.0.113.21', 'anon', 1201,
    $q$public.room_preview('PRV001')$q$),
  'ok=1200;last=ERR P0001 rate_limited%');

-- ================================================================== D. idle purge

-- Setup as superuser: one room 91 days idle (with a person and a vote), one 1 day idle.
-- replica role: setup only, so the touch trigger does not bump updated_at back to now.
set session_replication_role = replica;
insert into public.meet_rooms (code, name, updated_at) values ('OLD091', 'ancient', now() - interval '91 days');
insert into public.meet_people (id, room_code, name)
  values ('99999999-9999-9999-9999-999999999999', 'OLD091', 'Old Pat');
insert into public.meet_votes (room_code, person_id, venue_id, venue, vote)
  values ('OLD091', '99999999-9999-9999-9999-999999999999', 'v9', '{"name":"x"}', 1);
insert into public.meet_rooms (code, name, updated_at) values ('KEEP01', 'recent', now() - interval '1 day');
set session_replication_role = origin;

select pgtest.expect('D1 purge_idle_rooms deletes the 91-day-old room and returns 1',
  pgtest.run('anon', $q$public.purge_idle_rooms()$q$), 'OK 1');
select pgtest.expect('D2 the old room is gone, with its person and vote',
  ((select count(*) from public.meet_rooms where code = 'OLD091')
   + (select count(*) from public.meet_people where room_code = 'OLD091')
   + (select count(*) from public.meet_votes where room_code = 'OLD091'))::text, '0');
select pgtest.expect('D3 a 1-day-old room is not purged',
  (select count(*) from public.meet_rooms where code = 'KEEP01')::text, '1');
select pgtest.expect('D4 purge_idle_rooms: 10 accepted per minute, the 11th is rate_limited',
  pgtest.burst('203.0.113.30', 'anon', 11, $q$public.purge_idle_rooms()$q$),
  'ok=10;last=ERR P0001 rate_limited%');

-- ================================================================== results

select case when ok then 'PASS ' else 'FAIL ' end || name
       || case when ok then '' else '   (got: ' || coalesce(detail, '<null>') || ')' end
from pgtest.results order by seq;

select 'RESULT: ' || count(*) filter (where ok) || ' of ' || count(*) || ' checks passed'
from pgtest.results;

drop schema pgtest cascade;
