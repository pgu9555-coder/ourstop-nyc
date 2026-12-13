-- LOCAL TEST ONLY (migration 004 tests). Not for Supabase: it stands in for the
-- platform objects the real migrations rely on. Run before schema.sql.
--   * roles anon / authenticated / service_role (nologin), with Supabase's default
--     privileges so new tables and functions are granted to them (the migrations must
--     revoke what they should, the same as on a real project);
--   * schema extensions with pgcrypto (where Supabase keeps it);
--   * realtime.send(jsonb, text, text, boolean) that records each call in realtime.sent
--     instead of broadcasting, so the tests can see the "changed" signal.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon')          then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role')  then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create schema if not exists realtime;
create table if not exists realtime.sent (
  topic   text,
  event   text,
  payload jsonb,
  at      timestamptz not null default clock_timestamp()
);
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean)
returns void
language sql
as $$
  insert into realtime.sent (topic, event, payload) values ($3, $2, $1);
$$;
