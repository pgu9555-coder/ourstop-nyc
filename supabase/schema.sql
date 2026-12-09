-- Pintu NYC — Supabase schema (tables only).
-- Fresh install, in Supabase SQL Editor → New query:
--   1. paste this file → Run
--   2. paste supabase/migration_002a_rpcs.sql → Run      (REQUIRED)
--   3. paste supabase/migration_002b_lockdown.sql → Run  (REQUIRED)
-- Step 2 adds the room-code RPC functions and the realtime "changed" signal
-- that js/store.js uses; without it the app cannot read or write anything.
-- Step 3 makes the tables private. On a fresh project run them back to back;
-- on a live project follow supabase/LOCKDOWN_STEPS.md (zero downtime).
-- Tables are prefixed meet_ so they can live next to other apps' tables.

create table if not exists public.meet_rooms (
  code        text primary key check (code ~ '^[A-Z0-9]{6}$'),
  name        text not null check (char_length(name) between 1 and 60),
  meet        jsonb,          -- chosen meeting station
  meet_time   jsonb,          -- {date, time} in NYC time; null = leaving now
  bill        jsonb,          -- shared bill for splitting
  created_at  timestamptz not null default now()
  -- updated_at (and its trigger) is added by migration_002a_rpcs.sql
);

create table if not exists public.meet_people (
  id          uuid primary key,
  room_code   text not null references public.meet_rooms(code) on delete cascade,
  name        text not null check (char_length(name) between 1 and 40),
  origin      jsonb,          -- {label, lat, lon} or {label, station}
  venmo       text check (venmo is null or char_length(venmo) <= 40),
  created_at  timestamptz not null default now()
);
-- Upgrading an earlier install:
alter table public.meet_rooms add column if not exists meet_time jsonb;

create index if not exists meet_people_room_idx on public.meet_people(room_code);

create table if not exists public.meet_votes (
  room_code   text not null references public.meet_rooms(code) on delete cascade,
  person_id   uuid not null references public.meet_people(id) on delete cascade,
  venue_id    text not null,
  venue       jsonb not null, -- snapshot so everyone sees the same name/details
  vote        smallint not null check (vote in (-1, 1)),
  primary key (person_id, venue_id)
);
create index if not exists meet_votes_room_idx on public.meet_votes(room_code);

-- Access: RLS is on with NO policies, and anon has no table privileges.
-- The app only reaches rows through the SECURITY DEFINER functions in
-- migration_002a_rpcs.sql, each of which needs the room code. Do not add
-- "using (true)" policies back: that would let anyone with the public key
-- read every room. (Older versions of this file did that;
-- migration_002b_lockdown.sql removes those policies and table grants.)
alter table public.meet_rooms  enable row level security;
alter table public.meet_people enable row level security;
alter table public.meet_votes  enable row level security;

-- Live updates: NOT via the supabase_realtime publication any more. Triggers
-- in migration_002a_rpcs.sql broadcast an empty signal on room:<code>.
