-- Pintu NYC — migration 002b: lock down room data (REVOKE / DROP ONLY).
--
-- 中文摘要：
--   零停机方案的第二步。只有在下面两件事都做完以后才跑：
--     ① migration_002a_rpcs.sql 已经跑过（函数和广播触发器已存在）；
--     ② 新前端（js/store.js 走 RPC + Broadcast）已经部署上线，并用两台设备验证过。
--   本文件做的事：
--   1. 收回 anon / authenticated / public 对三张表的全部直接读写权限；
--   2. 删掉 using (true) 的开放策略，RLS 保持开启且不留任何策略（表对前端完全不可见）；
--   3. 把三张表移出 supabase_realtime publication（不再用 postgres_changes）。
--   跑完以后，还开着旧页面的人会读写失败，刷新一下就会拿到新前端。
--   可以重复运行（幂等）。回滚见 supabase/LOCKDOWN_STEPS.md。
--
-- How to run: SQL Editor -> New query -> paste this file -> Run.
-- Run ONLY after migration_002a_rpcs.sql AND after the RPC-based frontend is
-- live. Safe to re-run. Creates nothing; the RPCs from 002a (security
-- definer, owned by postgres) keep full access to the tables.

begin;

-- Refuse to run if 002a is missing: locking first would break every room.
do $$
begin
  if to_regprocedure('public.get_room(text)') is null
     or to_regprocedure('public.meet_notify_change()') is null then
    raise exception 'Run supabase/migration_002a_rpcs.sql first (get_room / meet_notify_change missing)';
  end if;
end $$;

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

-- ------------------------------------------------------------------ 2. realtime publication
-- Stop postgres_changes for these tables (the client listens to broadcast).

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

commit;

notify pgrst, 'reload schema';
