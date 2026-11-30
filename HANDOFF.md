# Pintu NYC 交接说明（给接手的 Claude）

> 最后更新 2026-12-01（一夜大改之后）。先读完这份，再动代码。用户用中文沟通，回复请用中文，简短直接。

## 1. 这是什么

**Pintu NYC**：纽约版「拼途」。一群朋友各自填出发地点 → 按 MTA 真实时刻表算出「谁坐车都不会太久」的公平地铁站 → 大家在附近餐厅/娱乐场所上左右滑（Tinder 式）→ 投过票的人都喜欢就是 match → 拍板「Go here」生成今晚的计划卡 → 记账、算谁给谁多少钱（含纽约税和小费，带 Venmo 链接）。另有「谁买单」转盘、我的行程、单人 Demo 房间。

- **线上**：https://pintu-nyc.vercel.app（Vercel，Hobby 计划，账号 pgu9555，项目名 **pintu-nyc**；旧项目 pintu-app 别碰）
- **用户目标**：拿去参加 NYU 创业比赛 / 上 Product Hunt；外观模仿用户原来的中文版 Pintu（米白纸色 + 深绿）。
- 用户是 NYU 学生，在纽约，用 Mac。中文版 Pintu 在腾讯云 CloudBase（与本项目无关，别动）。

## 2. 代码在哪（以 pintu-nyc 为准）

| 仓库 / 分支 | 作用 |
|---|---|
| **github.com/pgu9555-coder/pintu-nyc** `main` | **线上网站的真实代码**，push 到 main 就自动部署到 Vercel。 |
| `supabase-lockdown-v3` | 数据库权限锁定（零停机两步迁移），**未合并**，等用户跑 SQL 时一起上线。见 §4B。旧分支 `supabase-lockdown` 作废。 |
| github.com/pgu9555-coder/pintu-app | 早期副本，**已严重落后**，不要再用。 |

纯静态 HTML/CSS/原生 JS，无框架。Vercel：`npm run vercel-build` → `scripts/build-dist.cjs` 把站点复制到 `dist/`（**原地覆盖，不要改回先 rmSync** —— 一删 `dist/` Vercel 给 `api/` 打包时会读到一半报 ENOENT，这就是之前「加 api/ 就构建失败」的根因）。`vercel.json`：严格 CSP（无 `unsafe-inline`，Supabase 域名写死；改外部域名要同步改）+ `functions.excludeFiles` 让 `api/` 不打包 data。

**结构速览**（详见 README.md）：
- `js/app.js` 所有页面（hash 路由：`#/`、`#/meet`、`#/demo`、`#/r/CODE`、`/spots`、`/food`、`/room`、`/ledger`、`#/spin`、`#/trips`、`#/privacy` `#/terms` `#/contact`）。`storeFor(code)`：demo 房间永远走本地存储，其余走 Supabase——**新加任何房间读写都要用 `storeFor(code)`，别直接用 `store`**。
- `js/plan.js` 纯函数：投票者、match 规则、投票进度、计划对象、分享文案
- `js/subway.js` 地铁时间引擎 + 公平站排序 + 区名（按经纬度）；`js/split.js` 记账（整数美分，`settle()`、`mergeLedger()` 三方合并、`originOf()`、`tripStatus()`）；`js/hours.js` 营业时间；`js/places.js` 地点数据、食物分类、名字关键词覆盖、连锁店沉底、`safeUrl()`；`js/store.js` LocalStore / CloudStore（重连补数据、`unvote`、`parseBackup`）；`js/art.js` 无照片线稿
- `api/photo.js` Google 照片接口（已部署，没密钥时返回 503；5 秒超时、按 IP 限流、`PHOTO_ALLOWED_HOSTS` 环境变量）
- `design/v1/*.html` 用户批准的设计稿（390px），界面要照它做
- `tests/run.js`：`node tests/run.js` 必须全过（含 LocalStore、备份解析、plan、trips 状态等）
- 数据：`data/subway.json`（MTA）、`data/places/<站ID>.json`、`data/fun/<站ID>.json`、`data/chains.json`（≥8 家地址的连锁名）、`data/meta.json`（数据日期，页脚显示）
- `supabase/`：`schema.sql`（现状）+ 锁定迁移在 `supabase-lockdown-v3` 分支

## 3. 已完成并上线的（截至 2026-12-01）

**产品**
- 首页 hero（一句话 + Start a meetup + 三步图标 + 「Try a demo」），Join 和法律链接下移
- `#/demo`：本地单人 demo 房间（你 + Maya/Jun/Leo，预置喜欢和 3 笔账），不碰 Supabase，不进「我的行程」
- 邀请：「Invite friends」卡片（系统分享/复制）；朋友打开链接可**认领**房主代填的名字；认领后引导填出发地 → 「Start swiping →」
- 出发地搜索：边打边搜、车站行显示线路圆标 + 区名、地址去重
- Pick a spot（原 Food blind box）：朋友喜欢过的卡排最前并带标签；连锁店沉底；撤销上一张（↶ / Backspace）；方向键投票；投票进度行（谁滑完/谁没开始，点「—」可 nudge）；计数只算当前筛选
- match 规则：**只算投过票的人**，全员喜欢即 match；本设备只在**我也喜欢**之后才弹庆祝；庆祝卡有 Reserve / Map / **Go here** / Keep swiping
- 「Go here」拍板 → `room.meet.plan` → 计划卡常驻 /food /room /spots（时间、店、站、每人线路+分钟、Share plan / Reserve / Directions / Split the bill / Change plan）
- 账本：从 meetup 进入时自动预填「Dinner at <店>」全员 + 税小费；新账本 1 人时引导加人；删付款人被拦；三方合并防两人同时记账互相覆盖；收款人没 Venmo 时提示；全部付清显示「All settled 🎉」；只有房主或本人能删人（`bill.hostId`）
- 我的行程：状态徽章（Settled / You owe $X / Matched: … / Meeting at … / Picking a spot）
- 错误状态：服务器连不上显示「Can't reach the server」+ Retry（不再误报 Room not found）；地图两种瓦片都挂了有提示；地址搜索挂了提示用站名；报错文案都是人话
- 无障碍：axe 全页面 0 违规；焦点不丢；读屏只播报卡片变化
- Contact 邮箱 pgu9555@gmail.com（用户给的）；Privacy/Terms 补了运营者、13 岁以下、21+、纽约法律

**数据**
- 清掉 24 张赌博垃圾图（被劫持官网的 og:image）+ 可疑外域图 + 食堂条目；抓取脚本黑名单 + 测试防复发
- 名字关键词覆盖错误的 DOHMH 分类（osteria→意大利、bagel→Café、sushi→日本…）；sandwich 算正餐
- 照片现约 2,575 张（上次自动刷新后）；月度任务 Overpass 挂了会沿用上月数据并开 issue，不再整个失败；`data/meta.json` 写数据日期
- robots.txt、sitemap.xml、canonical、twitter 卡
- DOHMH 斜杠合并店名清理（392 行，如「Seahorse / Living Room / …」→「Seahorse」），月度构建同样处理
- 桌面端（≥1024px）两栏落地页 + CSS 手机框；手机布局不变
- service worker（`sw.js`，build-dist 按提交写版本号，有「Update available」条）：断网也能开行程/转盘/隐私/demo
- CI：`.github/workflows/ci.yml` 跑 `npm test` + `npm run smoke`（Playwright 冒烟：demo 全流程 + 本地建房）；月度任务加了 GTFS 刷新，测试会在时刻表到期前 30 天报警
- 旧房间升级后不会重放旧 match；两人同时 Go here 不会互相覆盖；后加入者在计划卡上有「Add where you're coming from」

## 4. 还没做完 / 等用户的（按顺序）

### A. 数据库权限锁定（公开发布前必须做）
- 现状仍是 `using (true)`：拿到 anon key 能读、改、**删光**所有房间。Privacy 页如实写着。
- 方案在分支 **`supabase-lockdown-v3`**：`supabase/migration_002a_rpcs.sql`（只加 RPC + 广播触发器，旧前端照常工作）→ 合并部署该分支 → 两台手机验证 → `migration_002b_lockdown.sql`（收回表权限）。步骤和 curl 验证在 `supabase/LOCKDOWN_STEPS.md`。已在本地 Postgres 跑通，**没在真实 Supabase 跑过**。
- 注意：main 后来加了 `CloudStore.unvote` 和 `meet.plan`/`bill.hostId`，分支已同步（如果还没，先把 `unvote` RPC 补进 002a 再合并）。
- 需要用户开着 Supabase SQL 编辑器，和你同步做，约 10 分钟。

### B. Google 照片
- 接口已上线（`/api/photo` → 503「photos not configured」）。**等用户建 Google 密钥**（Google Cloud → Places API (New) → API key 只限该 API → 配额每日约 30 → Vercel 环境变量 `GOOGLE_PLACES_KEY`）。
- 之后把 `js/config.js` 的 `GOOGLE_PHOTOS` 改 `true`（Privacy 页会自动显示 Google 照片那段），线上验收。

### C. 真机测试（只能用户做；本会话容器连不上 Supabase）
- 两部手机同一房间：建房 → 发链接 → 认领名字 → 各自投票 → match → Go here → 账本；删人是否同步；锁屏再回来有没有补数据
- iPhone Safari：地图、分享面板（`navigator.share`）、方向键无关

### D. 上线包（council 第二轮建议，需用户决定）
- 自定义域名（注意：换域名后 localStorage 不跟着走，要先提示备份；`api/photo.js` 的 `PHOTO_ALLOWED_HOSTS` 和 canonical/og/sitemap 要改）
- 隐私友好的统计（Privacy 页目前写「no analytics」，要改就先问用户）
- PH 素材：45 秒录屏、gallery 图；评审给过 tagline/描述/60 秒 demo 脚本草稿（在会话记录里，如需可重写）
- 桌面端落地页（现在 ≥1024 只是居中一列）

### E. 工程债
- 账本仍是读-改-写（已有三方合并），真正的修法是锁定分支里的 RPC
- service worker 的更新条和离线行为没在真机（尤其 iOS Safari）验过
- 数据里还有零星错配（如 Third Kingdom 的订位链接指向 Avant Garden）

## 5. 用户的偏好和规矩（务必遵守）

- **先测好再说上线**：每次上线后用 Playwright 打开线上站走流程再汇报。本容器连不上 `*.supabase.co`（代理 502），所以线上只能测 demo（`#/demo` 不碰 Supabase，可走完整流程）和静态页；真房间流程在本地用 `window.PINTU_CONFIG.SUPABASE_URL=''` 的本地模式 + 生产 CSP 头走一遍（脚本思路：起一个带 `vercel.json` CSP 头的本地服务器）。如实说明哪些没在线上验。
- 用户说「Opus 指挥、Haiku 干活」/「大脑给 Fable」：主会话审方案、审代码、合并、线上验收；实现派子代理（用独立 worktree，交卷后 rebase 到 main 再合并）。**避免 `git reset --hard` 和 `push -f`**（会被权限拦）。
- 每次改动都同步到 GitHub。数据机器人会往 main 推提交，推之前先 `git fetch` + rebase。
- **绝不让用户在聊天里贴密钥/token**；前端只放 Supabase anon key。
- 诚实汇报完成度，不报喜不报忧。
- 不要用插画当照片（线稿兜底是用户自己合并的）。
- 设计稿：https://claude.ai/artifact/UEvQHeE62R6wpowLNwfVjD ，用户选定 **v1**。
- Vercel 预览部署开了登录保护，Playwright 打不开；要么本地带 CSP 测，要么合 main 后测线上。

## 6. 接手后建议的第一步

1. `git clone` pintu-nyc → `node tests/run.js` → Playwright 打开线上 `#/demo` 走一遍（spots → Meet here → Pick a spot → YES → Go here → 计划卡 → Split the bill）。
2. 问用户：① 什么时候做数据库锁定（§4A）；② Google 密钥填了没（§4B）；③ 真机测试结果（§4C）。
3. 按 §4D/§4E 继续，或让用户再跑一轮 council 评审（本次用过的做法：三位独立评审 → 主席综合 → 派活修）。
