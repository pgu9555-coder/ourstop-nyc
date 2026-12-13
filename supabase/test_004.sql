-- Tests for migration 004. Run on a LOCAL throwaway database only, after
-- test_004_prelude.sql, schema.sql, 002a, 002b, 003 and 004. supabase/test_004_local.sh
-- does all of that and prints PASS/FAIL per check.
--
-- Each anon-facing call goes through pgtest.run(), which does SET ROLE anon, runs the
-- expression and reports 'OK <value>' or 'ERR <sqlstate> <message>'. Checks are
-- recorded with pgtest.expect(name, got, LIKE pattern). Everything else (verification
-- reads, setup) runs as the superuser.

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

create or replace function pgtest.expect(p_name text, p_got text, p_like text) returns void
language plpgsql as $$
begin
  insert into pgtest.results (name, ok, detail)
  values (p_name, coalesce(p_got like p_like, false), p_got);
end $$;

-- ================================================================== A. schema and grants

select pgtest.expect('A1 meet_rooms.admin_hash column exists',
  (select count(*) from information_schema.columns
   where table_schema = 'public' and table_name = 'meet_rooms' and column_name = 'admin_hash')::text, '1');
select pgtest.expect('A2 meet_people.rsvp column exists',
  (select count(*) from information_schema.columns
   where table_schema = 'public' and table_name = 'meet_people' and column_name = 'rsvp')::text, '1');
select pgtest.expect('A3 anon cannot read meet_rooms directly',
  pgtest.run('anon', '(select count(*) from public.meet_rooms)'), 'ERR 42501%');
select pgtest.expect('A4 anon cannot read meet_people directly',
  pgtest.run('anon', '(select count(*) from public.meet_people)'), 'ERR 42501%');
select pgtest.expect('A5 anon cannot read meet_rate',
  pgtest.run('anon', '(select count(*) from public.meet_rate)'), 'ERR 42501%');
select pgtest.expect('A6 anon cannot call meet_rate_hit directly',
  pgtest.run('anon', '(public.meet_rate_hit(''x'', 1))'), 'ERR 42501%');
select pgtest.expect('A7 anon cannot call the ledger helper directly',
  pgtest.run('anon', '(public.meet_ledger_apply(''AAAAAA'', ''add'', ''x'', ''{}''::jsonb))'), 'ERR 42501%');
select pgtest.expect('A8 anon can execute get_room',
  has_function_privilege('anon', 'public.get_room(text)', 'execute')::text, 'true');
select pgtest.expect('A9 anon can execute create_room (3-arg)',
  has_function_privilege('anon', 'public.create_room(text, text, text)', 'execute')::text, 'true');
select pgtest.expect('A10 anon can execute delete_room',
  has_function_privilege('anon', 'public.delete_room(text, text)', 'execute')::text, 'true');
select pgtest.expect('A11 anon can execute the three ledger RPCs',
  (has_function_privilege('anon', 'public.ledger_add(text, jsonb)', 'execute')
   and has_function_privilege('anon', 'public.ledger_update(text, text, jsonb)', 'execute')
   and has_function_privilege('anon', 'public.ledger_remove(text, text)', 'execute'))::text, 'true');
select pgtest.expect('A12 anon cannot execute meet_client_ip',
  has_function_privilege('anon', 'public.meet_client_ip()', 'execute')::text, 'false');
select pgtest.expect('A13 get_room is VOLATILE (it writes the rate counter)',
  (select provolatile::text from pg_proc where oid = 'public.get_room(text)'::regprocedure), 'v');
select pgtest.expect('A14 create brake threshold is 600',
  (select prosrc like '%>= 600%' from pg_proc where oid = 'public.meet_rooms_create_brake()'::regprocedure)::text, 'true');
select pgtest.expect('A15 meet_rate has RLS on',
  (select relrowsecurity from pg_class where oid = 'public.meet_rate'::regclass)::text, 'true');

-- ================================================================== B. per-visitor create limit

do $$
begin
  perform pgtest.ip('1.2.3.4');
  for i in 1..6 loop
    perform pgtest.expect('B1 create_room #' || i || ' from 1.2.3.4 is allowed',
      pgtest.run('anon', format('public.create_room(%L, %L)', 'RL000' || i, 'rate ' || i)), 'OK %');
  end loop;
  perform pgtest.expect('B2 create_room #7 from 1.2.3.4 in the same minute is rate_limited',
    pgtest.run('anon', format('public.create_room(%L, %L)', 'RL0007', 'rate 7')), 'ERR P0001 rate_limited%');
  perform pgtest.ip('5.6.7.8');
  perform pgtest.expect('B3 create_room from a different IP still works',
    pgtest.run('anon', format('public.create_room(%L, %L)', 'RL0100', 'other ip')), 'OK %');
end $$;

-- ================================================================== C. admin token, RSVP, get_room

do $$
begin
  perform pgtest.ip('10.0.0.1');
  perform pgtest.expect('C1 create_room (3-arg, admin token) works',
    pgtest.run('anon', $q$public.create_room('T4ADM1', 'Token room', 'token-for-room-one-0123')$q$), 'OK %');
  perform pgtest.expect('C2 admin token is stored as sha256 hex (not the token)',
    (select (admin_hash = encode(extensions.digest('token-for-room-one-0123', 'sha256'), 'hex')
             and admin_hash <> 'token-for-room-one-0123')::text
     from public.meet_rooms where code = 'T4ADM1'), 'true');
  perform pgtest.expect('C3 create_room (3-arg) rejects a short admin token',
    pgtest.run('anon', $q$public.create_room('T4SHRT', 'short', 'tiny')$q$), 'ERR 22023%');
  perform pgtest.expect('C4 add_person Ann',
    pgtest.run('anon', $q$public.add_person('T4ADM1', '11111111-1111-1111-1111-111111111111', 'Ann')$q$), 'OK %');
  perform pgtest.expect('C5 add_person Bob',
    pgtest.run('anon', $q$public.add_person('T4ADM1', '22222222-2222-2222-2222-222222222222', 'Bob')$q$), 'OK %');
  perform pgtest.expect('C6 get_room has no admin_hash anywhere in its output',
    pgtest.run('anon', $q$public.get_room('T4ADM1')::text not like '%admin_hash%'$q$), 'OK true');
  perform pgtest.expect('C7 get_room people include the rsvp key (null before an answer)',
    pgtest.run('anon', $q$(select p ? 'rsvp' from jsonb_array_elements(public.get_room('T4ADM1')::jsonb -> 'people') p where p ->> 'name' = 'Ann')$q$), 'OK true');
  perform pgtest.expect('C8 update_person rsvp = in',
    pgtest.run('anon', $q$public.update_person('T4ADM1', '11111111-1111-1111-1111-111111111111', '{"rsvp": "in"}'::jsonb)$q$), 'OK %');
  perform pgtest.expect('C9 get_room shows Ann rsvp = in',
    pgtest.run('anon', $q$(select p ->> 'rsvp' from jsonb_array_elements(public.get_room('T4ADM1')::jsonb -> 'people') p where p ->> 'name' = 'Ann')$q$), 'OK in');
  perform pgtest.expect('C10 update_person rsvp = bogus is refused',
    pgtest.run('anon', $q$public.update_person('T4ADM1', '11111111-1111-1111-1111-111111111111', '{"rsvp": "bogus"}'::jsonb)$q$), 'ERR 22023%');
  perform pgtest.expect('C11 update_person rsvp = null clears it',
    pgtest.run('anon', $q$public.update_person('T4ADM1', '11111111-1111-1111-1111-111111111111', '{"rsvp": null}'::jsonb)$q$), 'OK %');
  perform pgtest.expect('C12 after clearing, Ann rsvp is null',
    pgtest.run('anon', $q$(select p ->> 'rsvp' from jsonb_array_elements(public.get_room('T4ADM1')::jsonb -> 'people') p where p ->> 'name' = 'Ann')$q$), 'OK <null>');
  perform pgtest.expect('C13 update_person rsvp = maybe again',
    pgtest.run('anon', $q$public.update_person('T4ADM1', '11111111-1111-1111-1111-111111111111', '{"rsvp": "maybe"}'::jsonb)$q$), 'OK %');
  perform pgtest.expect('C14 vote as Ann (so delete_room has votes to cascade)',
    pgtest.run('anon', $q$public.vote('T4ADM1', '11111111-1111-1111-1111-111111111111', 'venue-1', '{"name":"Cafe"}'::jsonb, 1)$q$), 'OK %');
  -- delete_room: wrong token, then unknown room, then a room without a token
  perform pgtest.expect('C15 delete_room with the wrong token returns false',
    pgtest.run('anon', $q$public.delete_room('T4ADM1', 'wrong-token-wrong-0000')$q$), 'OK false');
  perform pgtest.expect('C16 delete_room with an empty token returns false',
    pgtest.run('anon', $q$public.delete_room('T4ADM1', '')$q$), 'OK false');
  perform pgtest.expect('C17 delete_room on an unknown room returns false',
    pgtest.run('anon', $q$public.delete_room('NOPE00', 'token-for-room-one-0123')$q$), 'OK false');
  perform pgtest.expect('C18 after wrong tokens the room is still there',
    (select count(*) from public.meet_rooms where code = 'T4ADM1')::text, '1');
  perform pgtest.expect('C19 delete_room with the right token returns true',
    pgtest.run('anon', $q$public.delete_room('T4ADM1', 'token-for-room-one-0123')$q$), 'OK true');
  perform pgtest.expect('C20 after the right token: room, people and votes are gone',
    ((select count(*) from public.meet_rooms where code = 'T4ADM1')
     + (select count(*) from public.meet_people where room_code = 'T4ADM1')
     + (select count(*) from public.meet_votes where room_code = 'T4ADM1'))::text, '0');
  perform pgtest.ip('10.0.0.2');
  perform pgtest.expect('C21 old 2-arg create_room still works (no token)',
    pgtest.run('anon', $q$public.create_room('OLD2AR', 'no token')$q$), 'OK %');
  perform pgtest.expect('C22 a room without a token cannot be deleted',
    pgtest.run('anon', $q$public.delete_room('OLD2AR', 'token-for-room-one-0123')$q$), 'OK false');
end $$;

-- ================================================================== D. ledger (atomic expense ops)

do $$
declare
  e1 text := '{"id":"e1","title":"Dinner","cents":1284,"payerId":"p1","among":["p1","p2"],"taxTip":true,"tipPct":20}';
  e2 text := '{"id":"e2","title":"Drinks","cents":800,"payerId":"p2","among":["p1","p2"],"taxTip":false,"tipPct":20}';
begin
  perform pgtest.ip('10.0.0.3');
  perform pgtest.expect('D0 create ledger room LED001',
    pgtest.run('anon', $q$public.create_room('LED001', 'Ledger room')$q$), 'OK %');
  perform pgtest.expect('D0b set bill (kind, origin, paid, hostId) via update_room',
    pgtest.run('anon', $q$public.update_room('LED001', '{"bill": {"kind":"ledger","origin":"ledger","paid":{"p1>p2":true},"hostId":"host-1","expenses":[]}}'::jsonb)$q$), 'OK %');
  perform pgtest.expect('D1 ledger_add e1',
    pgtest.run('anon', format('public.ledger_add(%L, %L::jsonb)', 'LED001', e1)), 'OK %');
  perform pgtest.expect('D2 ledger_add e2 (a second add keeps e1)',
    pgtest.run('anon', format('public.ledger_add(%L, %L::jsonb)', 'LED001', e2)), 'OK %');
  perform pgtest.expect('D3 two expenses after two adds',
    (select jsonb_array_length(public.get_room('LED001')::jsonb #> '{room,bill,expenses}'))::text, '2');
  perform pgtest.expect('D4 paid, hostId, kind and origin survive ledger writes',
    (select (public.get_room('LED001')::jsonb #>> '{room,bill,paid,p1>p2}') || '|' ||
            (public.get_room('LED001')::jsonb #>> '{room,bill,hostId}') || '|' ||
            (public.get_room('LED001')::jsonb #>> '{room,bill,kind}') || '|' ||
            (public.get_room('LED001')::jsonb #>> '{room,bill,origin}')), 'true|host-1|ledger|ledger');
  perform pgtest.expect('D5 ledger_add with an existing id replaces it in place (retry-safe)',
    pgtest.run('anon', format('public.ledger_add(%L, %L::jsonb)', 'LED001',
      replace(e1, '"Dinner"', '"Dinner v2"'))), 'OK %');
  perform pgtest.expect('D6 after the replace: still 2 expenses, e1 first, new title',
    (select (jsonb_array_length(public.get_room('LED001')::jsonb #> '{room,bill,expenses}')) || '|' ||
            (public.get_room('LED001')::jsonb #>> '{room,bill,expenses,0,title}'))::text, '2|Dinner v2');
  perform pgtest.expect('D7 ledger_update e2 title',
    pgtest.run('anon', format('public.ledger_update(%L, %L, %L::jsonb)', 'LED001', 'e2',
      replace(e2, '"Drinks"', '"Drinks and tip"'))), 'OK %');
  perform pgtest.expect('D8 e2 title updated, e1 untouched',
    (select (public.get_room('LED001')::jsonb #>> '{room,bill,expenses,1,title}') || '|' ||
            (public.get_room('LED001')::jsonb #>> '{room,bill,expenses,0,title}'))::text, 'Drinks and tip|Dinner v2');
  perform pgtest.expect('D9 ledger_update with a mismatched id is refused',
    pgtest.run('anon', format('public.ledger_update(%L, %L, %L::jsonb)', 'LED001', 'e1', e2)), 'ERR 22023%');
  perform pgtest.expect('D10 ledger_update of a missing expense is refused',
    pgtest.run('anon', format('public.ledger_update(%L, %L, %L::jsonb)', 'LED001', 'nope',
      replace(e2, '"e2"', '"nope"'))), 'ERR P0002 Expense not found%');
  perform pgtest.expect('D11 ledger_add with a text cents value is refused',
    pgtest.run('anon', format('public.ledger_add(%L, %L::jsonb)', 'LED001',
      replace(replace(e1, '"cents":1284', '"cents":"12.84"'), '"id":"e1"', '"id":"e9"'))), 'ERR 22023 expense amount%');
  perform pgtest.expect('D12 ledger_add with fractional cents is refused',
    pgtest.run('anon', format('public.ledger_add(%L, %L::jsonb)', 'LED001',
      replace(replace(e1, '"cents":1284', '"cents":12.5'), '"id":"e1"', '"id":"e9"'))), 'ERR 22023 expense amount%');
  perform pgtest.expect('D13 ledger_remove e1',
    pgtest.run('anon', format('public.ledger_remove(%L, %L)', 'LED001', 'e1')), 'OK %');
  perform pgtest.expect('D14 after remove: one expense left, it is e2',
    (select (jsonb_array_length(public.get_room('LED001')::jsonb #> '{room,bill,expenses}')) || '|' ||
            (public.get_room('LED001')::jsonb #>> '{room,bill,expenses,0,id}'))::text, '1|e2');
  perform pgtest.expect('D15 ledger_remove of an already-removed id is not an error',
    pgtest.run('anon', format('public.ledger_remove(%L, %L)', 'LED001', 'e1')), 'OK %');
  perform pgtest.expect('D16 ledger op on an unknown room is refused',
    pgtest.run('anon', format('public.ledger_add(%L, %L::jsonb)', 'NOPE00', e1)), 'ERR P0002 Room not found%');
  perform pgtest.expect('D17 ledger writes fire the room "changed" signal',
    (select count(*) > 0 from realtime.sent where topic = 'room:LED001' and event = 'changed')::text, 'true');
  perform pgtest.expect('D18 ledger writes bump updated_at',
    (select updated_at > now() - interval '5 minutes' from public.meet_rooms where code = 'LED001')::text, 'true');
end $$;

-- ================================================================== E. idle purge

set session_replication_role = replica;   -- setup only: skip triggers so updated_at stays old
insert into public.meet_rooms (code, name, updated_at) values ('OLDRM1', 'ancient', now() - interval '91 days');
insert into public.meet_rooms (code, name, updated_at) values ('FRESH1', 'recent', now() - interval '1 day');
insert into public.meet_people (id, room_code, name)
  values ('33333333-3333-3333-3333-333333333333', 'OLDRM1', 'Old Pat');
insert into public.meet_votes (room_code, person_id, venue_id, venue, vote)
  values ('OLDRM1', '33333333-3333-3333-3333-333333333333', 'v9', '{"name":"x"}', 1);
set session_replication_role = origin;

select pgtest.expect('E0 setup: old room, its person and vote exist',
  ((select count(*) from public.meet_rooms where code = 'OLDRM1')
   + (select count(*) from public.meet_people where room_code = 'OLDRM1')
   + (select count(*) from public.meet_votes where room_code = 'OLDRM1'))::text, '3');

do $$
begin
  perform pgtest.ip('10.0.0.4');
  perform pgtest.expect('E1 create_room runs (and purges)',
    pgtest.run('anon', $q$public.create_room('PURGE1', 'trigger the purge')$q$), 'OK %');
end $$;

select pgtest.expect('E2 the 91-day-old room is purged',
  (select count(*) from public.meet_rooms where code = 'OLDRM1')::text, '0');
select pgtest.expect('E3 its people and votes cascade away',
  ((select count(*) from public.meet_people where room_code = 'OLDRM1')
   + (select count(*) from public.meet_votes where room_code = 'OLDRM1'))::text, '0');
select pgtest.expect('E4 a 1-day-old room is not purged',
  (select count(*) from public.meet_rooms where code = 'FRESH1')::text, '1');

-- ================================================================== F. activity touch on deletes

do $$
begin
  perform pgtest.ip('10.0.0.5');
  perform pgtest.expect('F0 create room TCH001',
    pgtest.run('anon', $q$public.create_room('TCH001', 'touch test')$q$), 'OK %');
  perform pgtest.expect('F1 add_person Cy',
    pgtest.run('anon', $q$public.add_person('TCH001', '44444444-4444-4444-4444-444444444444', 'Cy')$q$), 'OK %');
end $$;

set session_replication_role = replica;
update public.meet_rooms set updated_at = now() - interval '2 hours' where code = 'TCH001';
set session_replication_role = origin;

do $$
begin
  perform pgtest.ip('10.0.0.5');
  perform pgtest.expect('F2 remove_person bumps the room updated_at (delete is activity now)',
    pgtest.run('anon', $q$public.remove_person('TCH001', '44444444-4444-4444-4444-444444444444')$q$), 'OK %');
end $$;
select pgtest.expect('F3 room updated_at is recent after the delete',
  (select updated_at > now() - interval '5 minutes' from public.meet_rooms where code = 'TCH001')::text, 'true');

-- ================================================================== results

select case when ok then 'PASS ' else 'FAIL ' end || name
       || case when ok then '' else '   (got: ' || coalesce(detail, '<null>') || ')' end
from pgtest.results order by seq;

select 'RESULT: ' || count(*) filter (where ok) || ' of ' || count(*) || ' checks passed'
from pgtest.results;

drop schema pgtest cascade;
