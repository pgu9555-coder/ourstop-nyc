-- Pintu NYC — migration 004: per-visitor limits, room admin token + delete,
-- idle purge, RSVP, and atomic ledger ops. Run after 002a, 002b and 003.
--
-- 中文摘要：
--   1. 按访客 IP 限流（meet_rate 表）：create_room 每分钟 6 次，get_room 240，add_person 30；
--      全站建房刹车从每分钟 120 提高到 600。
--   2. 房间管理口令：create_room 第三个参数保存口令的 sha256；delete_room(code, 口令) 凭口令删房。
--   3. 创建房间时顺便清理 90 天没动过的房间（每次最多 50 个）。
--   4. 人员 RSVP：in / maybe / out。
--   5. 账本原子操作 ledger_add / ledger_update / ledger_remove：锁住房间行，只改 bill 里的 expenses，
--      两个人同时记账不会丢。
--   可重复运行（幂等），一个事务。回滚见 supabase/MIGRATION_004.md。
--
-- How to run: Supabase dashboard -> SQL Editor -> New query -> paste this file -> Run.
--
-- Caveats (read before relying on the limits):
--   * The per-IP key is cf-connecting-ip, else the first x-forwarded-for entry,
--     else the shared bucket 'unknown'. The request headers come from the
--     caller, so a caller who sends its own header value can pick its own key.
--     This slows scripts that do not spoof headers; it is not a hard limit.
--   * Denied calls raise 'rate_limited' (P0001). The transaction rolls back,
--     so only accepted calls increment the counter.
--   * get_room is VOLATILE on purpose: it writes meet_rate. supabase-js calls
--     RPCs with POST, so this works. Do not mark it stable again.
--   * admin_hash is an unsalted sha256 of the admin token. That is enough
--     because the token is random and at least 16 characters (the client
--     generates it). Do not use it for human-chosen passwords.

begin;

-- ------------------------------------------------------------------ 0. precondition check

do $$
begin
  if to_regprocedure('public.meet_valid_code(text)') is null
     or to_regprocedure('public.meet_check_size(jsonb, int, text)') is null
     or to_regprocedure('public.meet_notify_change()') is null
     or to_regprocedure('public.meet_touch_room()') is null
     or to_regprocedure('public.update_person(text, uuid, jsonb)') is null then
    raise exception 'Run migrations 002a, 002b and 003 first';
  end if;
end $$;

-- ------------------------------------------------------------------ 1. columns and rate table

-- Admin token hash (null for rooms made before this migration: they cannot be deleted by token).
alter table public.meet_rooms add column if not exists admin_hash text;

-- RSVP: 'in', 'maybe', 'out', or null (no answer yet).
alter table public.meet_people add column if not exists rsvp text
  check (rsvp in ('in', 'maybe', 'out'));

-- One row per (visitor IP, action, minute). Nothing outside these functions may read or write it.
create table if not exists public.meet_rate (
  ip      text        not null,
  bucket  timestamptz not null,
  action  text        not null,
  n       int         not null default 0 check (n >= 0),
  primary key (ip, action, bucket)
);
alter table public.meet_rate enable row level security;   -- no policies: nobody but owner sees rows
revoke all on table public.meet_rate from public, anon, authenticated;

-- ------------------------------------------------------------------ 2. client IP and rate limit

-- Client IP from the PostgREST request headers. Works without a request (null setting).
create or replace function public.meet_client_ip()
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  h  jsonb;
  ip text;
begin
  h := nullif(current_setting('request.headers', true), '')::jsonb;
  ip := coalesce(
    nullif(btrim(h ->> 'cf-connecting-ip'), ''),
    nullif(btrim(split_part(h ->> 'x-forwarded-for', ',', 1)), ''),
    'unknown');
  return left(ip, 64);
end $$;

-- Count this call in the current minute for (ip, action); raise if over p_limit.
-- About 1% of calls also delete buckets older than 10 minutes.
create or replace function public.meet_rate_hit(p_action text, p_limit int)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  insert into public.meet_rate (ip, bucket, action, n)
  values (public.meet_client_ip(), date_trunc('minute', now()), p_action, 1)
  on conflict (ip, action, bucket) do update set n = public.meet_rate.n + 1
  returning n into v_n;

  if v_n > p_limit then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if random() < 0.01 then
    delete from public.meet_rate where bucket < now() - interval '10 minutes';
  end if;
end $$;

-- ------------------------------------------------------------------ 3. admin token hash

-- sha256 hex of the admin token. Supabase installs pgcrypto in schema "extensions";
-- the public fallback covers a project where it lives in public. Dynamic SQL so this
-- function still compiles when neither exists (it raises a clear error when called).
create or replace function public.meet_admin_hash(p_admin text)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  h text;
begin
  if to_regprocedure('extensions.digest(text, text)') is not null then
    execute 'select encode(extensions.digest($1, ''sha256''), ''hex'')' into h using p_admin;
  elsif to_regprocedure('public.digest(text, text)') is not null then
    execute 'select encode(public.digest($1, ''sha256''), ''hex'')' into h using p_admin;
  else
    raise exception 'pgcrypto is not installed' using errcode = '0A000';
  end if;
  return h;
end $$;

-- ------------------------------------------------------------------ 4. create brake (120 -> 600 per minute)

create or replace function public.meet_rooms_create_brake()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.meet_rooms
      where created_at > now() - interval '1 minute') >= 600 then
    raise exception 'Too many new rooms right now. Please try again in a minute.'
      using errcode = '54000';
  end if;
  return new;
end $$;

-- ------------------------------------------------------------------ 5. activity touch also on deletes

-- A person or vote being removed also counts as room activity (it used to be
-- insert/update only). Still at most one bump per room per hour.
create or replace function public.meet_touch_room()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  v_code := case when tg_op = 'DELETE' then old.room_code else new.room_code end;
  update public.meet_rooms set updated_at = now()
  where code = v_code and updated_at < now() - interval '1 hour';
  return null;  -- AFTER trigger: return value is ignored
end $$;

drop trigger if exists meet_people_touch on public.meet_people;
drop trigger if exists meet_votes_touch  on public.meet_votes;
create trigger meet_people_touch after insert or update or delete on public.meet_people
  for each row execute function public.meet_touch_room();
create trigger meet_votes_touch  after insert or update or delete on public.meet_votes
  for each row execute function public.meet_touch_room();

-- ------------------------------------------------------------------ 6. rooms: create, delete, get

-- Shared body for both create_room overloads. p_admin_hash may be null (old 2-argument callers).
-- Purges up to 50 rooms untouched for 90 days first (their people and votes cascade).
create or replace function public.meet_create_room(p_code text, p_name text, p_admin_hash text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.meet_rooms;
begin
  perform public.meet_rate_hit('create_room', 6);
  if not public.meet_valid_code(p_code) then
    raise exception 'Room codes are 6 to 10 letters and numbers.' using errcode = '22023';
  end if;

  delete from public.meet_rooms
  where code in (select code from public.meet_rooms
                 where updated_at < now() - interval '90 days'
                 limit 50);

  insert into public.meet_rooms (code, name, admin_hash)
  values (p_code, p_name, p_admin_hash)
  returning * into r;
  return (to_jsonb(r) - 'admin_hash')::json;
end $$;

-- Old 2-argument signature (unchanged for callers). No admin token.
create or replace function public.create_room(p_code text, p_name text)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.meet_create_room(p_code, p_name, null);
end $$;

-- New: with a room admin token (at least 16 characters). Only its hash is stored.
create or replace function public.create_room(p_code text, p_name text, p_admin text)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_admin is null or char_length(p_admin) < 16 then
    raise exception 'Admin token must be at least 16 characters.' using errcode = '22023';
  end if;
  return public.meet_create_room(p_code, p_name, public.meet_admin_hash(p_admin));
end $$;

-- Delete a room (people and votes cascade) if the token matches. Returns false otherwise,
-- including for unknown rooms and rooms without an admin token.
create or replace function public.delete_room(p_code text, p_admin text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash text;
begin
  if p_admin is null or char_length(p_admin) = 0 then
    return false;
  end if;
  select admin_hash into v_hash from public.meet_rooms where code = p_code;
  if v_hash is null or v_hash <> public.meet_admin_hash(p_admin) then
    return false;
  end if;
  delete from public.meet_rooms where code = p_code;
  return true;
end $$;

-- Whole room: {room, people, votes}, or null if the code does not exist.
-- The room never includes admin_hash. People include rsvp.
-- VOLATILE because it writes the rate counter (see the caveats at the top).
create or replace function public.get_room(p_code text)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_out json;
begin
  perform public.meet_rate_hit('get_room', 240);
  if not public.meet_valid_code(p_code) then
    return null;
  end if;
  select json_build_object(
    'room',   (to_jsonb(r) - 'admin_hash')::json,
    'people', coalesce((select json_agg(p order by p.created_at, p.id)
                        from public.meet_people p where p.room_code = r.code), '[]'::json),
    'votes',  coalesce((select json_agg(v)
                        from public.meet_votes v where v.room_code = r.code), '[]'::json)
  ) into v_out
  from public.meet_rooms r
  where r.code = p_code;
  return v_out;
end $$;

-- ------------------------------------------------------------------ 7. people: add (rate), update (rsvp)

-- add_person: same as migration_003 (30 people per room), plus 30 calls per minute per IP.
create or replace function public.add_person(p_code text, p_id uuid, p_name text,
                                             p_origin jsonb default null, p_venmo text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare p public.meet_people;
begin
  perform public.meet_rate_hit('add_person', 30);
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

-- update_person: adds rsvp. Allowed keys: name, origin, venmo, rsvp.
-- rsvp: 'in' | 'maybe' | 'out' sets it; null or "" clears it.
create or replace function public.update_person(p_code text, p_id uuid, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rsvp text;
begin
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

-- ------------------------------------------------------------------ 8. ledger: atomic expense ops

-- Shared body for ledger_add / ledger_update / ledger_remove. It locks the room row and
-- changes ONLY bill.expenses. kind, origin, paid and hostId are kept as they are.
-- Concurrent calls queue on the row lock, so none is lost.
-- Expense shape (from js/app.js): {id, title, cents, payerId, among[], taxTip, tipPct}.
-- p_op: 'add' (appends; same id = replace in place, so retries are safe),
--       'update' (replace by id; "Expense not found" if absent),
--       'remove' (drop by id; no error if absent).
-- Change notifications: the UPDATE of meet_rooms fires meet_rooms_notify, the same
-- "changed" broadcast as update_room. Nothing extra is sent here.
create or replace function public.meet_ledger_apply(p_code text, p_op text, p_id text, p_expense jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r    public.meet_rooms;
  b    jsonb;
  exps jsonb;
begin
  if p_op not in ('add', 'update', 'remove') then
    raise exception 'bad ledger op' using errcode = '22023';
  end if;
  if p_id is null or char_length(p_id) not between 1 and 64 then
    raise exception 'expense id is required' using errcode = '22023';
  end if;
  if p_op <> 'remove' then
    if p_expense is null or jsonb_typeof(p_expense) <> 'object' then
      raise exception 'expense must be an object' using errcode = '22023';
    end if;
    if p_expense ->> 'id' is distinct from p_id then
      raise exception 'expense id does not match' using errcode = '22023';
    end if;
    -- Two checks, not one: SQL does not promise OR short-circuits, so the
    -- numeric cast must only run once we know cents is a JSON number.
    if jsonb_typeof(p_expense -> 'cents') is distinct from 'number' then
      raise exception 'expense amount is invalid' using errcode = '22023';
    end if;
    if (p_expense ->> 'cents')::numeric <> trunc((p_expense ->> 'cents')::numeric)
       or (p_expense ->> 'cents')::numeric not between 1 and 1000000000 then
      raise exception 'expense amount is invalid' using errcode = '22023';
    end if;
  end if;

  select * into r from public.meet_rooms where code = p_code for update;
  if not found then
    raise exception 'Room not found' using errcode = 'P0002';
  end if;

  b := coalesce(r.bill, '{}'::jsonb);
  if jsonb_typeof(b) <> 'object' then
    raise exception 'bill is not an object; nothing changed' using errcode = 'XX001';
  end if;
  exps := coalesce(b -> 'expenses', '[]'::jsonb);
  if jsonb_typeof(exps) <> 'array' then
    raise exception 'ledger expenses are not a list; nothing changed' using errcode = 'XX001';
  end if;

  -- Same defaults saveLedger() writes (js/app.js): origin = originOf(room) || 'meetup'.
  if b ->> 'origin' is distinct from 'ledger' and b ->> 'origin' is distinct from 'meetup' then
    b := b || jsonb_build_object('origin',
      case when b ->> 'kind' = 'ledger' and r.meet is null then 'ledger' else 'meetup' end);
  end if;
  b := b || '{"kind": "ledger"}'::jsonb;

  if p_op = 'add' then
    if exists (select 1 from jsonb_array_elements(exps) x where x ->> 'id' = p_id) then
      select coalesce(jsonb_agg(case when x ->> 'id' = p_id then p_expense else x end order by o), '[]'::jsonb)
        into exps from jsonb_array_elements(exps) with ordinality as t(x, o);
    else
      exps := exps || jsonb_build_array(p_expense);
    end if;
  elsif p_op = 'update' then
    if not exists (select 1 from jsonb_array_elements(exps) x where x ->> 'id' = p_id) then
      raise exception 'Expense not found' using errcode = 'P0002';
    end if;
    select coalesce(jsonb_agg(case when x ->> 'id' = p_id then p_expense else x end order by o), '[]'::jsonb)
      into exps from jsonb_array_elements(exps) with ordinality as t(x, o);
  else  -- remove
    select coalesce(jsonb_agg(x order by o), '[]'::jsonb)
      into exps from jsonb_array_elements(exps) with ordinality as t(x, o)
      where (x ->> 'id') is distinct from p_id;
  end if;

  b := b || jsonb_build_object('expenses', exps);
  perform public.meet_check_size(b, 200000, 'bill');   -- same cap as update_room
  update public.meet_rooms set bill = b where code = p_code;   -- bumps updated_at, fires "changed"
end $$;

create or replace function public.ledger_add(p_code text, p_expense jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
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
  perform public.meet_ledger_apply(p_code, 'update', p_expense_id, p_expense);
end $$;

create or replace function public.ledger_remove(p_code text, p_expense_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.meet_ledger_apply(p_code, 'remove', p_expense_id, null);
end $$;

-- ------------------------------------------------------------------ 9. execute grants
-- Same pattern as 002a/003: nobody but anon calls the RPCs. Helpers are closed to everyone.

revoke all on function public.meet_client_ip()                                   from public, anon, authenticated;
revoke all on function public.meet_rate_hit(text, int)                           from public, anon, authenticated;
revoke all on function public.meet_admin_hash(text)                              from public, anon, authenticated;
revoke all on function public.meet_create_room(text, text, text)                 from public, anon, authenticated;
revoke all on function public.meet_ledger_apply(text, text, text, jsonb)         from public, anon, authenticated;
revoke all on function public.meet_touch_room()                                  from public, anon, authenticated;
revoke all on function public.meet_rooms_create_brake()                          from public, anon, authenticated;
revoke all on function public.get_room(text)                                     from public, anon, authenticated;
revoke all on function public.create_room(text, text)                            from public, anon, authenticated;
revoke all on function public.create_room(text, text, text)                      from public, anon, authenticated;
revoke all on function public.delete_room(text, text)                            from public, anon, authenticated;
revoke all on function public.add_person(text, uuid, text, jsonb, text)          from public, anon, authenticated;
revoke all on function public.update_person(text, uuid, jsonb)                   from public, anon, authenticated;
revoke all on function public.ledger_add(text, jsonb)                            from public, anon, authenticated;
revoke all on function public.ledger_update(text, text, jsonb)                  from public, anon, authenticated;
revoke all on function public.ledger_remove(text, text)                         from public, anon, authenticated;

grant execute on function public.get_room(text)                                  to anon;
grant execute on function public.create_room(text, text)                        to anon;
grant execute on function public.create_room(text, text, text)                  to anon;
grant execute on function public.delete_room(text, text)                        to anon;
grant execute on function public.add_person(text, uuid, text, jsonb, text)      to anon;
grant execute on function public.update_person(text, uuid, jsonb)               to anon;
grant execute on function public.ledger_add(text, jsonb)                        to anon;
grant execute on function public.ledger_update(text, text, jsonb)               to anon;
grant execute on function public.ledger_remove(text, text)                      to anon;

commit;

notify pgrst, 'reload schema';
