# OurStop（原 Pintu NYC）交接说明（给接手的 Claude）

> 2026-12-14: council 复评（设计 7.5、增长 6.0、质量 7.3）后修完 10 个小问题；migration_005 已上正式库（写操作按 IP 限流：vote/unvote 300/分、update_room/update_person/ledger 60、remove_person 30；room_preview 供 /r/ 预览用；purge_idle_rooms 由每日 keepalive 调用）。新增 .github/workflows/live-check.yml：每天在正式环境跑建房→加人→记账→预览→删房，失败自动开 issue。上线迁移后记得 `notify pgrst, 'reload schema'`。截至今天数据库里基本都是测试房间，尚无真实用户数据。
> 2026-12-13: 大改版上线（council 评审后 5 批，Opus 指挥 Haiku 实现）：手机首页静态缩略图+点开全屏视频；提示条移到顶部；44px 点击区；邀请页重做；/r/CODE 房间链接（api/r.js 按房间生成预览，CSP 有 base-uri 'none'，所以改写为根相对路径，不能用 <base>）；滑卡 v2（整卡照片+Filters 面板）；锁定计划选日期时间+.ics；计划票据页+RSVP；公平站 v2（可滑卡片、公平线、Least total）；账本 v2（余额优先）；起点页地图优先；Trips「Meet again」；房间设置（组织者口令 pintu_admin_<CODE>、#/r/CODE/settings?admin=、删除房间）。
> 数据库 migration_004 已上正式库（2026-12-13）：按 IP 限流（cf-connecting-ip）、create_room 三参数+delete_room、90 天闲置清理（在 create_room 时执行）、meet_people.rsvp、ledger_add/update/remove 原子记账。上线后需要 `notify pgrst, 'reload schema'`，否则 get_room 会被当作只读而报错。备份在会话 scratchpad，未入库。
> 未做：MTA 停运提醒（沙盒连不上 MTA）、公开统计页和订位/推荐位（等用户决定）。已知小问题：公平线上时间相近的头像会重叠；Backup & restore 不带 lastPlan/people。
> 2026-12-11: 首页视频是 img/promo.mp4（竖版宣传片，素材与合成脚本在会话 scratchpad，未入库）；img/demo.mp4 只为旧缓存页面保留，可在 2027-01 后删除。sw.js 对 index.html/js/css 改为 network-first。
> 2026-12-10: GitHub 仓库已改名为 pgu9555-coder/ourstop-nyc 并公开；旧地址自动跳转。
> 2026-12-10 产品名由 Pintu 改名为 **OurStop**（仅用户可见文案、图标、分享图）。内部键保持旧前缀：localStorage `pintu_*`、`window.Pintu*`、Supabase 表/函数、Vercel 项目与域名 pintu-nyc.vercel.app都没改（GitHub 仓库后来已改名，见上一行）。

> 最后更新 2026-12-10：照片已转存到本站并经 NudeNet 审核（2,018 张，见 §3b）；首页精简上线；council 第三轮修复上线（见 §3a）；数据库锁定 + migration 003 已上线；Supabase 每日保活（get_room）。先读完这份，再动代码。用户用中文沟通，回复请用中文，简短直接。

## 1. 这是什么

**Pintu NYC**：纽约版「拼途」。一群朋友各自填出发地点 → 按 MTA 真实时刻表算出「谁坐车都不会太久」的公平地铁站 → 大家在附近餐厅/娱乐场所上左右滑（Tinder 式）→ 投过票的人都喜欢就是 match → 拍板「Go here」生成今晚的计划卡 → 记账、算谁给谁多少钱（含纽约税和小费，带 Venmo 链接）。另有「谁买单」转盘、我的行程、单人 Demo 房间。

- **线上**：https://pintu-nyc.vercel.app（Vercel，Hobby 计划，账号 pgu9555，项目名 **pintu-nyc**；旧项目 pintu-app 别碰）
- **用户目标**：拿去参加 NYU 创业比赛 / 上 Product Hunt；外观模仿用户原来的中文版 Pintu（米白纸色 + 深绿）。
- 用户是 NYU 学生，在纽约，用 Mac。中文版 Pintu 在腾讯云 CloudBase（与本项目无关，别动）。

## 2. 代码在哪（以 pintu-nyc 为准）

| 仓库 / 分支 | 作用 |
|---|---|
| **github.com/pgu9555-coder/ourstop-nyc** `main` | **线上网站的真实代码**，push 到 main 就自动部署到 Vercel。 |
| `supabase-lockdown-v3` | **已于 2026-12-09 合并上线**（见 §4A）。旧分支 `supabase-lockdown`、`-v2` 作废。 |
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

## 3a. 2026-12-10 council 第三轮（三位评审 → 主席综合 → 修复，已上线并线上实测）

用户决定：match 规则**保持「投过票的人都喜欢就算」**，但显示「N of M have swiped」；分类标签「常用 5 个 + More ▾」；**不加统计**；**暂不升级** Supabase/Vercel 付费；房间码改 **9 位**（兼容 6–10 位）；首页精简**先出设计图**（画布 https://claude.ai/artifact/UEvQHeE62R6wpowLNwfVjD 第三排：Home · now / Home · trimmed / Trips · tools moved here），**等用户拍板再改代码**。

已上线：
- 账本：Settle up 标签独占「Who pays whom」+ Venmo + Mark paid；全部付清只显示「All settled 🎉」并划掉已付行。
- 记账金额：开税+小费时标签「Subtotal (before tax & tip)」，关时「Total paid」，下方实时显示含税总额；手动记账默认关税小费，Split the bill 预填的「Dinner at <店>」默认开。
- 被邀请者：未认领身份时顶部先显示「<房主> invited you · Meeting at <站> · I'm <名字>」；Invite 卡对他们隐藏；认领后有「Start swiping →」。
- 卡片：无地址显示「N min walk from <站>」；美食和 Night out 跨列表去重（`Places.dedupeVenues`：名字相同或一个是另一个的完整前缀且≥5 字、100 m 内）；DOHMH 原始分类改友好标签（`Places.cuisineLabel`）；Café/Dessert 去掉零售（`Places.isRetail`）。
- match 文案：「2 of 4 have swiped · X haven't swiped yet」，修了「You hasn't」。
- 「Reserve」只在真订位平台出现，否则叫「Website」。
- 筛选：All / Open then / 本站最多的 5 类 / More ▾。
- 9 位房间码（`CODE_LEN`），路由和加入接受 6–10 位。
- 实时同步兜底：频道没连上时每 20 秒轮询；broadcast 防抖（立即一次 + 800ms 内最多再一次）。
- **migration 003 已在生产执行**：房间码约束 6–10 位、`meet_valid_code`、每人 500 票 / 每房 3000 票、每房 30 人、投票快照 ≤2000 字节。
- 照片白名单收紧：共享托管域名（S3/CloudFront/googleapis/fbcdn 等）要求桶名/路径与餐厅官网名匹配；`scripts/photo_report.py` 看会丢多少（约 118/7808，下次月度构建生效）。
- 数据骤减保护：新一轮地点数 < 上次 70% 拒绝写入。
- 保活任务改为调 `get_room`（锁表后读表会 401），已手动触发跑通。

council 提出但**未做**：首页精简（等设计图拍板）；建房按 IP 限流（Vercel 函数/Turnstile）；照片缩略图转存+审核；账本 compare-and-set；坐标精度降到 ~100 m；90 天清理房间的 pg_cron；Supabase Pro / Vercel Pro（用户暂不升级；Vercel Hobby 条款是非商业用途）；比赛侧：真实用户牵引测试（5–10 个 NYU 群发链接，统计第二人加入率 / match 率 / 两周复用）、商业模式页、PH 素材。

### 3b. 照片转存 + 审核（分支 photo-mirror，未合并/未跑）
- `scripts/mirror_photos.py`：月度任务里下载每张照片一次 → NudeNet 3.4.2（CPU、免费、阈值 0.30）审核 → 480px WebP 存 `img/p/<sha1(url)[:16]>.webp`，数据第 10 列改成 `img/p/...`，清单 `data/photo-manifest.json`。模型装不上就失败，不会跳过审核；下载失败 >40% 退出且不改数据。
- 只跑转存：Actions → Refresh places data → Run workflow → `mirror_only: true`。
- 合并后要做：跑一次 mirror_only → 把 Privacy 页 Place photos 一段改成「我们每月下载并审核一次，由 Pintu 自己提供」→ 评估是否把 CSP `img-src` 的 `https:` 收紧（地图底图和 Google 照片还需要）。
- 注意：`scripts/__pycache__` 里有被提交的 .pyc（历史遗留），别再往里加。

- **首页精简已上线**（用户批准设计图）：首页只留 hero + 「Got a link or code from a friend?」+「Tools in Trips →」；账本、转盘、备份恢复移到 Trips 页「Tools」区。
- **照片转存首次运行完成（2026-12-10）**：2,094 个照片地址 → 2,018 张存为 `img/p/*.webp`（共 ~41MB），24 张被 NudeNet 拦下（看文件名多为食物照误判，约 1%，阈值 0.30 保持保守），4 张太小，48 张下载失败（多为 Wikimedia 429 限流）。线上卡片不再请求任何餐厅官网图片。CSP `img-src` 已收紧为 `'self' data: tile.openstreetmap.org server.arcgisonline.com *.googleusercontent.com`（后者留给将来的 Google 照片）。Privacy 页文案已更新。
- 可改进：Wikimedia 下载加带联系方式的 User-Agent 并降速，减少 429。

## 4. 还没做完 / 等用户的（按顺序）

### A. 数据库权限锁定 —— ✅ 2026-12-09 已完成
- 002a（RPC + 广播触发器）和 002b（收回表权限、删开放策略、移出 realtime publication）都已在真实 Supabase 跑过；前端走 `get_room/create_room/update_room/add_person/update_person/remove_person/vote/unvote` 这些 RPC，实时同步用 Broadcast 频道 `room:<code>`。
- 验证：anon key 直接读三张表 → `42501 permission denied`；错误/差一位的房间码调 `get_room` → `null`；正确房间码 → 只返回该房间；002a 之前建的旧房间照常打开。线上两人实测（建房、认领、出发地、Meet here、投票 match、Go here、账本）全部通过，前端 0 次直接读表。
- 执行方式：Supabase Management API `POST https://api.supabase.com/v1/projects/dgsyrzbdwqtmhisdoiyf/database/query`（本会话环境里 api.supabase.com 的 token 由代理注入，命令里写 `Authorization: Bearer dummy` 即可）。回滚 SQL 在 `supabase/LOCKDOWN_STEPS.md` §⑥。
- 锁定前的三张表已备份（22 房间 / 50 人 / 72 票），只存在当时会话的临时目录。
- 测试遗留：线上库里有若干「Alice’s meetup」测试房间（Alice/Bob），无害，可删。
- 已知限制（文档里写过）：6 位房间码可被大量猜测、RPC 无按人限流；以后可改 8 位码或加 Edge Function 限流。

### B. Google 照片
- 接口已上线（`/api/photo` → 503「photos not configured」）。**等用户建 Google 密钥**（Google Cloud → Places API (New) → API key 只限该 API → 配额每日约 30 → Vercel 环境变量 `GOOGLE_PLACES_KEY`）。
- 之后把 `js/config.js` 的 `GOOGLE_PHOTOS` 改 `true`（Privacy 页会自动显示 Google 照片那段），线上验收。

### C. 真机测试
- **2026-12-09 线上用两个独立浏览器实测通过**（锁定前、锁定后各一轮）：建房 → 加 Bob → Bob 另一浏览器认领 → 出发地对方约 0.7 秒出现 → Meet here → 两人都喜欢 → 双方 match → Go here（有 `confirm()`，Playwright 要 `page.on('dialog', d => d.accept())`）→ 对方约 1.3 秒出现计划卡 → Split the bill 预填「Dinner at <店>」，$84.50 → $108.90 → 对方约 4 秒同步。
- **Supabase 曾被自动暂停（INACTIVE）**：免费项目闲置约一周就暂停，线上所有真实房间都会坏（只有 demo 能用）。已用 Management API `POST /v1/projects/dgsyrzbdwqtmhisdoiyf/restore` 恢复，数据完好；已加 `.github/workflows/supabase-keepalive.yml` 每天读一次保活。线上再报「Can't reach the server」时先查 `GET https://api.supabase.com/v1/projects/dgsyrzbdwqtmhisdoiyf` 的 status。
- 仍需用户在真手机上补测（容器测不了）：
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

- **先测好再说上线**：每次上线后用 Playwright 打开线上站走流程再汇报。有的会话容器连不上 `*.supabase.co`（代理 502；也可能是项目被暂停了，先查状态），所以线上只能测 demo（`#/demo` 不碰 Supabase，可走完整流程）和静态页；真房间流程在本地用 `window.PINTU_CONFIG.SUPABASE_URL=''` 的本地模式 + 生产 CSP 头走一遍（脚本思路：起一个带 `vercel.json` CSP 头的本地服务器）。如实说明哪些没在线上验。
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
