# Supabase 权限收紧：零停机操作步骤

目的：拿到前端公开的 anon key 也**读不到、改不了**别人的房间；只有知道房间码才能读写那个房间。实时同步继续可用。整个过程中**任何时候房间都能正常打开**。

改动内容：
- `supabase/migration_002a_rpcs.sql`（**只加不减**）：新增必须带房间码的函数 `get_room / create_room / update_room / add_person / update_person / remove_person / vote / unvote`，授权 anon 调用；新增触发器，数据一变就向频道 `room:<房间码>` 广播一个空的 `changed` 信号（不带任何数据）；`meet_rooms` 加 `updated_at` 列（自动维护）；全站每分钟最多新建 120 个房间（粗略的防刷闸门，不是按人限流；超了会提示 "Too many new rooms right now"）；一段注释掉的 pg_cron 定时清理（90 天没动过的房间）。**不碰**表权限、开放策略和 publication，所以旧前端照常工作。
- `supabase/migration_002b_lockdown.sql`（**只减**）：收回三张表（`meet_rooms / meet_people / meet_votes`）对 anon / authenticated 的所有权限，删掉 `using (true)` 策略，把三张表移出 `supabase_realtime` publication。如果 002a 没跑过，它会直接报错拒绝执行。
- `js/store.js`：改为调用上面这些函数，订阅改为 Broadcast。

两个 SQL 文件都可以重复运行（幂等），都包在 `begin; … commit;` 里：报错时整段回滚，不会只跑一半。

## 前提条件（先确认）

- **要合并的是 `supabase-lockdown-v2` 分支**（已基于最新 `main` 重做：保留撤销投票、断线重连刷新、演示房间、备份恢复、锁定计划 `meet.plan`、房主 `bill.hostId`）。旧的 `supabase-lockdown` 分支别合并。
- **`unvote`（撤销投票 Undo）属于 002a**：新前端的 Undo 调用 `unvote` 函数。如果之前跑过不含 `unvote` 的旧版 002a，再完整跑一遍最新的 002a 即可（幂等）。
- **Realtime → Settings →「Allow public access」保持开启**（默认就是开）。我们用公开 Broadcast 频道，信号里没有任何数据，所以不需要 private channel 或 `realtime.messages` 的策略。如果这个开关是关的，实时同步会停，但刷新页面仍能看到最新数据。
- **`realtime.send` 可用**（现在的 Supabase 项目都有）。可在 SQL Editor 里检查：
  ```sql
  select to_regprocedure('realtime.send(jsonb, text, text, boolean)');
  ```
  应返回 `realtime.send(jsonb,text,text,boolean)`，不是空。002a 跑的时候如果找不到它，会显示一条 WARNING（不会失败），那样实时信号发不出去。

## 顺序一览

| 步骤 | 做什么 | 跑完之后 |
|---|---|---|
| ① | 跑 002a | 旧前端、新前端都能用 |
| ② | 合并分支、部署新前端 | 线上是新前端；旧前端（还没刷新的页面）也还能用 |
| ③ | 两台设备实测 | — |
| ④ | 跑 002b | 只有新前端能用；表彻底锁住 |
| ⑤ | curl 验证 | — |

②和④之间表还是开放的，Privacy 页的说法要到④之后才完全成立，所以③验证通过后**当天**就跑④。

## ① 跑 002a（什么都不会坏）

1. Supabase 控制台 → 项目 `dgsyrzbdwqtmhisdoiyf` → 左侧 **SQL Editor** → **New query**。
2. 把 `supabase/migration_002a_rpcs.sql` 全部内容粘进去 → **Run**。
3. 应显示 `Success. No rows returned`（可能还有几条 `NOTICE … does not exist, skipping`，正常）。报错的话整段会回滚，把报错原文发给 Claude。
4. 检查：
   - **Database → Functions**：能看到 `get_room`、`create_room`、`update_room`、`add_person`、`update_person`、`remove_person`、`vote`、`unvote`、`meet_check_size`、`meet_notify_change`、`meet_touch_room`、`meet_rooms_set_updated_at`、`meet_rooms_create_brake`。
   - **Database → Triggers**：`meet_rooms` 有 `meet_rooms_notify`、`meet_rooms_updated_at`、`meet_rooms_create_brake`；`meet_people` 有 `meet_people_notify`、`meet_people_touch`；`meet_votes` 有 `meet_votes_notify`、`meet_votes_touch`。
   - **Database → Tables → meet_rooms**：多了 `updated_at` 列。
   - 打开线上网站（这时还是旧前端），进一个房间、改点东西：应该一切照旧。

## ② 合并 / 部署新前端

1. 把远端的 `supabase-lockdown-v2` 分支合并到 `main`（不是旧的 `supabase-lockdown`，那个没有撤销投票的 `unvote`），Vercel 自动部署。
2. 部署完后打开网站，浏览器开发者工具 → Network：应看到对 `/rest/v1/rpc/...` 的请求，**不应**再有 `/rest/v1/meet_rooms` 之类的直接读表请求。
3. 这时表权限还没收，所以还开着旧页面的人也不受影响。

## ③ 两台设备验证

1. 手机 A 建房间，加自己；手机 B（或另一个浏览器的无痕窗口）用房间码加入。
2. B 改出发地 / 投票 / 选 Meet here / 记一笔账 → A 应在几秒内自动更新，不用刷新。反过来再试一次。
3. 一台设备断网几秒再连上（或切到后台再回来）→ 应自动追上期间的改动。
4. 打开一个 002a 之前建的旧房间：应该照常能打开、能改。

有任何一项不对，**不要跑④**，先按下面的回滚②处理，把现象发给 Claude。

## ④ 跑 002b（收紧权限）

1. SQL Editor → New query → 粘贴 `supabase/migration_002b_lockdown.sql` → **Run**。
2. 应显示 `Success. No rows returned`。如果报 `Run supabase/migration_002a_rpcs.sql first`，说明①没跑，先跑①。
3. 检查：
   - **Database → Tables**（或 Authentication → Policies）：三张 `meet_` 表都显示 **RLS enabled**，且**没有任何策略**（"No policies"）。这是故意的。
   - **Database → Publications → supabase_realtime**：三张 `meet_` 表**已不在**里面（不再用 postgres_changes）。
4. 还开着旧页面、一直没刷新的人，会看到读写失败；刷新一下就拿到新前端。
5. 在两台设备上把③的第 2 步快速再做一遍。

## ⑤ 用 curl 验证（只用 anon key）

在自己电脑的终端里运行。**不要把 key 贴到聊天里**；anon key 本来就在 `js/config.js` 里，是公开的。

```bash
export SB_URL="https://dgsyrzbdwqtmhisdoiyf.supabase.co"
export SB_ANON="<js/config.js 里的 SUPABASE_ANON_KEY>"

# (a) 直接读表：必须失败或为空
curl -s -i "$SB_URL/rest/v1/meet_rooms?select=*" \
  -H "apikey: $SB_ANON" -H "Authorization: Bearer $SB_ANON"
```
期望：HTTP `401` 或 `403`，内容含 `permission denied for table meet_rooms`（代码 `42501`）；或者 `[]`。**只要返回了任何房间数据，就是没锁住。** 对 `meet_people`、`meet_votes` 各试一次（把网址里的表名换掉）。

```bash
# (b) 用错误的房间码调用 get_room：必须什么都拿不到
curl -s -i -X POST "$SB_URL/rest/v1/rpc/get_room" \
  -H "apikey: $SB_ANON" -H "Authorization: Bearer $SB_ANON" \
  -H "Content-Type: application/json" -d '{"p_code":"ZZZZZZ"}'
```
期望：HTTP `200`，内容是 `null`。

```bash
# (c) 用一个真实房间码：应返回 {"room":…,"people":[…],"votes":[…]}
curl -s -X POST "$SB_URL/rest/v1/rpc/get_room" \
  -H "apikey: $SB_ANON" -H "Authorization: Bearer $SB_ANON" \
  -H "Content-Type: application/json" -d '{"p_code":"<真实的6位码>"}'

# (d) 往别的房间里的人身上写：必须报错 "Person not found in this room"
curl -s -X POST "$SB_URL/rest/v1/rpc/update_person" \
  -H "apikey: $SB_ANON" -H "Authorization: Bearer $SB_ANON" \
  -H "Content-Type: application/json" \
  -d '{"p_code":"ZZZZZZ","p_id":"00000000-0000-4000-8000-000000000000","p_patch":{"venmo":"x"}}'

# (e) 错一位的房间码也必须返回 null：把 (c) 里真实房间码的最后一位换成别的字母
curl -s -X POST "$SB_URL/rest/v1/rpc/get_room" \
  -H "apikey: $SB_ANON" -H "Authorization: Bearer $SB_ANON" \
  -H "Content-Type: application/json" -d '{"p_code":"<真实码改掉最后一位>"}'
```
期望：(e) 的内容是 `null`，不是那个房间，也不是别的房间。

（(a) 在④之前跑会返回数据，这是正常的：表要到④才锁。(b)–(e) 在①之后就应该符合期望。）

## ⑥ 回滚（每一步）

**回滚①（撤掉 002a）**：只在还没部署新前端、或者新前端已回滚时做（新前端离不开这些函数）。002a 不影响旧前端，所以一般不用回滚。确实要撤：

```sql
begin;
drop trigger if exists meet_rooms_notify       on public.meet_rooms;
drop trigger if exists meet_people_notify      on public.meet_people;
drop trigger if exists meet_votes_notify       on public.meet_votes;
drop trigger if exists meet_people_touch       on public.meet_people;
drop trigger if exists meet_votes_touch        on public.meet_votes;
drop trigger if exists meet_rooms_updated_at   on public.meet_rooms;
drop trigger if exists meet_rooms_create_brake on public.meet_rooms;
drop function if exists public.get_room(text), public.create_room(text, text),
  public.update_room(text, jsonb), public.add_person(text, uuid, text, jsonb, text),
  public.update_person(text, uuid, jsonb), public.remove_person(text, uuid),
  public.vote(text, uuid, text, jsonb, int), public.unvote(text, uuid, text),
  public.meet_check_size(jsonb, int, text),
  public.meet_notify_change(), public.meet_touch_room(),
  public.meet_rooms_set_updated_at(), public.meet_rooms_create_brake();
commit;
notify pgrst, 'reload schema';
```
`updated_at` 列可以留着，不影响任何东西。

**回滚②（撤掉新前端）**：Vercel → Deployments → 上一个部署 → **Promote / Instant Rollback**。只要还没跑④，旧前端立即正常；002a 留着无害。如果已经跑了④，要先做「回滚④」，再回滚前端。

**回滚③**：③只是验证，不改任何东西。不通过就做「回滚②」。

**回滚④（撤掉 002b，恢复开放访问）**：只在新前端有问题、需要回到旧前端时做。在 SQL Editor 运行：

```sql
begin;
grant select, insert, update, delete on public.meet_rooms, public.meet_people, public.meet_votes to anon;
drop policy if exists "meet_rooms open"  on public.meet_rooms;
drop policy if exists "meet_people open" on public.meet_people;
drop policy if exists "meet_votes open"  on public.meet_votes;
create policy "meet_rooms open"  on public.meet_rooms  for all to anon using (true) with check (true);
create policy "meet_people open" on public.meet_people for all to anon using (true) with check (true);
create policy "meet_votes open"  on public.meet_votes  for all to anon using (true) with check (true);
alter publication supabase_realtime add table public.meet_rooms, public.meet_people, public.meet_votes;
commit;
```

（如果 `alter publication` 报 "already member"，说明表还在里面，删掉那一行再跑。）然后做「回滚②」。注意：回滚后数据又会变成所有人可读，修好后要尽快重新跑④。

**回滚⑤**：⑤只是验证。(a) 返回了数据 → ④没生效，重新跑④；(b)/(e) 返回了房间 → 立刻告诉 Claude。

## 可选：定时清理旧房间（pg_cron）

002a 末尾有一段注释掉的 `cron.schedule`，每天删除 90 天没动过（`updated_at` 没变）的房间。默认不开，因为项目里不一定启用了 pg_cron。要开：**Database → Extensions** 搜 `pg_cron` → Enable；然后把那段（去掉行首的 `-- `）单独粘到 SQL Editor 里运行。查看：`select * from cron.job;`，停用：`select cron.unschedule('pintu-delete-stale-rooms');`。

## 已知限制（房间码长度见 migration 003：新房间 9 位）

- 房间码仍是 6 位（约 8.9 亿种组合），函数没有按人限流（RPC 拿不到对方 IP），理论上可以被大量猜测。建房只有一个全站每分钟 120 个的上限；被人刷满时，所有人在那一分钟内都建不了新房间。如要更稳，可以以后改成 8 位码或加 Edge Function 限流。
- 任何人都能猜一个频道名去听 `changed` 信号，但信号里没有数据，只能知道「这个房间有变化」。
