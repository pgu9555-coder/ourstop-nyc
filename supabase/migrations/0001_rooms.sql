-- Midlane NYC shared rooms. The Vercel gateway uses the service role and
-- performs membership checks before every read/write; these policies are a
-- second line of defence for direct Supabase access and future realtime use.
create extension if not exists pgcrypto;

create table if not exists public.rooms (
  id uuid primary key,
  code text not null unique,
  tool_type text not null check (tool_type in ('midpoint', 'ledger')),
  name text not null,
  owner_uid text not null,
  client_request_id text,
  status text not null default 'active' check (status in ('active', 'closed')),
  revision bigint not null default 0,
  state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);

create unique index if not exists rooms_owner_client_request_idx
  on public.rooms (owner_uid, client_request_id)
  where client_request_id is not null and client_request_id <> '';

create table if not exists public.room_memberships (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  uid text not null,
  display_name text not null,
  role text not null default 'member' check (role in ('owner', 'member')),
  membership_epoch text not null,
  active boolean not null default true,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  unique (room_id, uid)
);

create index if not exists room_memberships_uid_active_idx
  on public.room_memberships (uid, active);
create index if not exists room_memberships_room_active_idx
  on public.room_memberships (room_id, active);

alter table public.rooms enable row level security;
alter table public.room_memberships enable row level security;

-- Browser access is intentionally not granted. The guarded Vercel route is
-- the only public boundary and uses the service role server-side.
revoke all on public.rooms from anon, authenticated;
revoke all on public.room_memberships from anon, authenticated;

do $$
begin
  alter publication supabase_realtime add table public.rooms;
exception when duplicate_object then null;
end $$;
