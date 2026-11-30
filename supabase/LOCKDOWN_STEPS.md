# Supabase 权限收紧：操作步骤

目的：拿到前端公开的 anon key 也**读不到、改不了**别人的房间；只有知道房间码才能读写那个房间。实时同步继续可用。

改动内容：
- `supabase/migration_002_lockdown.sql`：收回三张表（`meet_rooms / meet_people / meet_votes`）对 anon 的所有权限，删掉 `using (true)` 策略；新增必须带房间码的函数 `get_room / create_room / update_room / add_person / update_person / remove_person / vote`；新增触发器，数据一变就向频道 `room:<房间码>` 广播一个空的 `changed` 信号（不带任何数据）。
- `js/store.js`：改为调用上面这些函数，订阅改为 Broadcast。

## 重要：顺序

迁移和新前端必须**一起上线**：
- 迁移跑完后，**旧前端**会立刻无法读写（它直接读表）。
- **新前端**在迁移跑之前也无法工作（函数还不存在）。

建议：先把新代码合并到一个分支，准备好部署；然后跑迁移；跑完马上部署新前端（main）。中间会有 1～2 分钟房间打不开，属正常。

## 1. 跑迁移

1. 打开 Supabase 控制台 → 项目 `dgsyrzbdwqtmhisdoiyf` → 左侧 **SQL Editor** → **New query**。
2. 把 `supabase/migration_002_lockdown.sql` 全部内容粘进去 → **Run**。
3. 应显示 `Success. No rows returned`。如果报错，整段会回滚（文件里有 `begin; … commit;`），把报错原文发给 Claude。
4. 这个文件可以重复运行，不会出问题。

## 2. 在控制台里检查

- **Database → Tables**（或 Authentication → Policies）：三张 `meet_` 表都显示 **RLS enabled**，且**没有任何策略**（"No policies"）。这是故意的。
- **Database → Functions**：能看到 `get_room`、`create_room`、`update_room`、`add_person`、`update_person`、`remove_person`、`vote`、`meet_check_size`、`meet_notify_change`。
- **Database → Triggers**：三张表各有一个 `meet_*_notify` 触发器。
- **Database → Publications → supabase_realtime**：三张 `meet_` 表**已不在**里面（不再用 postgres_changes）。
- **Realtime → Settings**：「Allow public access」（允许公开频道）保持**开启**（默认就是开）。我们用的是公开 Broadcast 频道，信号里没有任何数据，所以不需要设置 private channel 或 `realtime.messages` 的策略。如果这个开关被关了，实时同步会停，但刷新页面仍能看到最新数据。

## 3. 用 curl 验证（只用 anon key）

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
```

## 4. 在网站上实测（部署新前端之后）

1. 手机 A 建房间，加自己；手机 B（或另一个浏览器的无痕窗口）用房间码加入。
2. B 改出发地 / 投票 / 选 Meet here / 记一笔账 → A 应在几秒内自动更新，不用刷新。
3. 打开浏览器开发者工具 → Network：应看到对 `/rest/v1/rpc/...` 的请求，**不应**再有 `/rest/v1/meet_rooms` 之类的直接读表请求。
4. 旧房间（迁移前建的）应该照常能打开。

## 5. 回滚（万一线上出问题）

先把前端回滚到上一个部署（Vercel → Deployments → 上一个 → Promote / Instant Rollback），再在 SQL Editor 运行：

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

（如果 `alter publication` 报 "already member"，说明表还在里面，删掉那一行再跑。）函数和触发器可以留着，不影响旧前端。注意：回滚后数据又会变成所有人可读，修好后要尽快重新跑迁移。

## 已知限制

- 房间码仍是 6 位（约 8.9 亿种组合），函数没有限流，理论上可以被大量猜测。如要更稳，可以以后改成 8 位码或加 Edge Function 限流。
- 任何人都能猜一个频道名去听 `changed` 信号，但信号里没有数据，只能知道「这个房间有变化」。
