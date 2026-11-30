# Pintu NYC 交接说明（给接手的 Claude）

> 写于 2026-11-30。先读完这份，再动代码。用户用中文沟通，回复请用中文，简短直接。

## 1. 这是什么

**Pintu NYC**：纽约版「拼途」。一群朋友各自填出发地点 → 按 MTA 真实时刻表算出「谁坐车都不会太久」的公平地铁站 → 大家在附近餐厅/娱乐场所上左右滑（Tinder 式盲盒）→ 全员都喜欢就是 match → 记账、算谁给谁多少钱（含纽约税和小费，带 Venmo 链接）。另有「谁买单」转盘、我的行程。

- **线上**：https://pintu-nyc.vercel.app（Vercel，Hobby 计划，账号 pgu9555）
- **用户目标**：把它做成一个能拿去参加 NYU 创业比赛 / 上 Product Hunt 的完整产品；外观要尽量模仿用户原来的中文版 Pintu（米白纸色 + 深绿）。
- 用户是 NYU 学生，在纽约，用 Mac。中文版 Pintu 在腾讯云 CloudBase（与本项目无关，别动）。

## 2. 代码在哪（重要：以 pintu-nyc 为准）

| 仓库 | 作用 |
|---|---|
| **github.com/pgu9555-coder/pintu-nyc** `main` | **线上网站的真实代码**，push 到 main 就自动部署到 Vercel。**以它为准。** |
| github.com/pgu9555-coder/pintu-app 分支 `claude/goal-feature-launch-wqznsb` 的 `nyc/` 目录 | 早期的开发副本。**已经落后**：2026-11-15 用户在 pintu-nyc 合并了 PR #1（更多免费照片、`js/art.js` 线稿兜底图、App 图标、分享预览图、`GOOGLE_PHOTOS` 开关），这些不在 pintu-app 里。建议以后直接在 pintu-nyc 上开发，或先把 pintu-nyc 同步回 pintu-app。 |

纯静态 HTML/CSS/原生 JS，无框架。Vercel 构建：`npm run vercel-build` → `scripts/build-dist.cjs` 把 `index.html css js data vendor img…` 复制到 `dist/`。`vercel.json` 里有严格 CSP（改外部域名时要同步改 CSP，否则线上直接被拦）。

**结构速览**（详见 README.md）：
- `js/app.js` 所有页面（hash 路由：`#/` 首页、`#/meet`、`#/r/CODE`、`/spots`、`/food`、`/room`、`/ledger`、`#/spin`、`#/trips`、`#/privacy` `#/terms` `#/contact`）
- `js/subway.js` 地铁时间引擎 + 公平站排序；`js/split.js` 记账（整数美分，`settle()`）；`js/hours.js` 营业时间解析；`js/places.js` 地点数据 + 食物分类；`js/store.js` Supabase 实时房间（无 key 时用本地模式）；`js/art.js` 无照片卡片的线稿图
- `design/v1/*.html` 用户批准的设计稿（390px 手机屏），界面要照它做
- `tests/run.js`：`node tests/run.js` 必须全过
- 数据：`data/subway.json`（MTA）、`data/places/<站ID>.json`（餐厅）、`data/fun/<站ID>.json`（娱乐）

## 3. 已完成并上线的

- 8 个主页面 + Privacy/Terms/Contact，按 v1 设计（米白 #F6F3EA、卡片 #FFFDF6、深绿 #0F3D36、珊瑚/金/蓝/粉强调色、IBM Plex Sans）
- Supabase 实时房间（项目 `dgsyrzbdwqtmhisdoiyf`，us-east-1，表 `meet_rooms/meet_people/meet_votes`，前端只放 anon key）
- **餐厅数据**：纽约卫生局 DOHMH 约 1.7 万家，每站每个小类保留最近 20 家；约 4,700 家有营业时间（OSM 匹配）、约 450 家有订位链接（Resy/OpenTable/Tock/SevenRooms）、**照片约 1,768 家**（官网分享图 / OSM / Wikidata，PR #1 后）
- **食物分类**（一屏全显示，可换行）：Asian（点开有 Chinese/Japanese/Korean/Thai & SE Asian/Asian Fusion）、Pizza & Italian、American、Latin、Middle Eastern、Indian、European、Seafood、Healthy & Veggie、Café & Brunch、Dessert；「All」只显示正餐；「Open then」是独立开关
- **Night out 娱乐**：Bars(21+)、Karaoke、Games(保龄/台球/电玩/密室/迷你高尔夫)、Shows & music(喜剧/现场音乐/电影院)、Clubs(21+)，来自 OSM + DOHMH 按名字补充，半径 800m
- 地图：OpenStreetMap 瓦片直连；4 秒加载不出或报错自动切 Esri 浅灰底图（用户在 NYU 网络下 OSM 可能连不上）。**不要给瓦片加 CSS filter**（iOS Safari 会变黑）；**不要用服务器转发 OSM 瓦片**（OSM 会返回 Access blocked）
- 有照片的卡片排最前；无照片显示菜系色块 + 线稿；同名店去重
- **数据每月自动更新**：`.github/workflows/places-data.yml`（GitHub Actions，每月 3 号 + 改了 `scripts/build_*.py` 时触发）依次跑 `build_places.py` → `build_extras.py` → `build_fun.py` → 测试 → 提交 data。已加 `pipefail` 和「extras 字段必须存在」的测试，防止再出现数据缺字段还上线的事故

## 4. 进行中 / 被卡住的（下一步要做的）

### A. Google 地图照片（最高优先级，用户想要大部分卡片都有真照片）
- 方案已定：Google Places API (New)。找店（Text Search IDs only）和取照片编号（Place Details IDs only，含 `photos` 字段）**免费不限量**；只有取照片本身（Place Photo media）收费：**每月前 1,000 张免费，之后 $7/千张**。照片不能缓存（Google 条款），place ID 可以缓存。
- 代码已写好但**没上线**：
  - 服务端：`/api/photo?name=&lat=&lon=` → 返回 `{uri, author, authorUri}`。备份在旧会话里，内容要点：校验 Referer 只允许 pintu-nyc 域名、NYC 坐标范围、三步调用 Google、`Cache-Control: no-store`、密钥读 `process.env.GOOGLE_PLACES_KEY`。需要重写的话照这个逻辑写在 `api/photo.js`。
  - 前端：`js/app.js` 里有 `fillGooglePhotos()`，只在卡片翻到最上面时请求、每次访问最多 60 次、照片上显示「作者 · Google Maps」；由 `js/config.js` 的 `GOOGLE_PHOTOS` 开关控制（现在是 `false`）。
- **卡点 1：Vercel 一加 `api/` 目录（哪怕一个最小的 hello 函数）就构建失败**：`Command "vercel build" exited with 1`。已排除 Node 版本（`package.json` 里写 `engines.node: 22.x` 也失败，日志警告「engines 覆盖了项目设置」）。**真正的报错那一行还没拿到**——需要用户在 Vercel 部署页的 Deploy Logs 里搜 `Error` 截图。可以从 GitHub commit status 拿到失败部署链接（`curl https://api.github.com/repos/pgu9555-coder/pintu-nyc/commits/<sha>/statuses`）。可能原因待查：项目的 Framework Preset / Root Directory / Output Directory 设置与 `vercel.json` 的 `outputDirectory: dist` + `api/` 冲突。实在不行的备选：把照片接口放到 Supabase Edge Function。
  - 试验时请用**单独分支**（会生成 Preview 部署，不影响线上），别直接推 main。
- **卡点 2：用户还没建 Google 密钥**。需要用户自己做（要绑信用卡，Claude 不能代填付款信息）：Google Cloud 建项目 → 启用 **Places API (New)** → Credentials 建 API key → 「API restrictions」只勾 Places API (New) → Quotas 把照片每日上限设约 30 → 在 **Vercel 项目 Settings → Environment Variables** 加 `GOOGLE_PLACES_KEY`。上线后把 `GOOGLE_PHOTOS` 改成 `true`，并在 Privacy 页说明照片来自 Google。

### B. 安全：Supabase 读权限全开（代码已改，等用户在 Supabase 跑迁移）
原来 RLS 是 `using (true)`，拿到 anon key 就能读**所有**房间（名字、出发地、Venmo 用户名）。
已改，分两步（零停机）：
- `supabase/migration_002a_rpcs.sql`（只加不减）：必须带房间码的 security definer 函数（`get_room / create_room / update_room / add_person / update_person / remove_person / vote / unvote`）；触发器向 `room:<code>` 广播空的 `changed` 信号；`meet_rooms.updated_at`；全站每分钟最多新建 120 个房间的粗限流；注释掉的 pg_cron 90 天清理。跑完旧前端照常可用。
- `supabase/migration_002b_lockdown.sql`（只减）：收回表权限、删开放策略、移出 realtime publication。新前端上线并验证后再跑。
`js/store.js` 已改为调用这些 RPC + Broadcast。顺序：002a → 部署新前端 → 两台设备验证 → 002b。步骤、curl 验证、每步回滚见 `supabase/LOCKDOWN_STEPS.md`。
剩余风险：6 位房间码（约 8.9 亿种）可被暴力猜测，RPC 没有按人限流（只有全站建房上限）。

### C. 真机测试（需要用户配合）
- 两部手机同时进一个房间，测实时同步（从未在两台真机上验证过）
- iPhone Safari（地图变黑问题删掉滤镜后还没确认）
- 照片在手机上能否显示

### D. 上 Product Hunt 前的打磨
- Contact 页没有邮箱（`config.js` 的 `CONTACT_EMAIL` 为空；**不要擅自用用户的个人邮箱**，要问）
- 自定义域名（现在是 vercel.app）
- 页面标题已从「Food blind box」改名为「Pick a spot」（路由 `/food` 与 CSS 类名不变）
- 分享预览图、App 图标已在 PR #1 做了

## 5. 用户的偏好和规矩（务必遵守）

- **先测好再说上线**：用户因为我没在线上实测就让他去试而发过火。每次上线后要**用真浏览器（Playwright）打开 https://pintu-nyc.vercel.app 走一遍完整流程**再汇报。本会话的环境已在网络白名单加了：pintu-nyc.vercel.app、Supabase 项目域名、OSM 瓦片/Nominatim/Overpass、Esri、data.cityofnewyork.us。餐厅官网图片域名访问不了，照片本身只能间接验证——如实说明。
- 用户希望「Opus 指挥、Haiku 干活」：大的实现可以开 Haiku 子会话（`create_session`，环境 `pintu-app`），由你写规格、审代码、线上验收。紧急修复自己做也行。
- 每次改动都要同步到 GitHub（用户明确要求过）。
- **绝不让用户在聊天里贴密钥/token**；前端只能放 Supabase anon key。
- 用户希望看到的是诚实的完成度，不要报喜不报忧；做不到的（比如控制他的 Mac——本会话没有 Computer use 工具，他的设置里也找不到这个开关）直接说清楚并给替代方案。
- 不要用插画当照片（用户明确拒绝过插画方案；PR #1 加的线稿兜底是用户自己合并的）。
- 设计稿画布（Claude 的 Design artifact）：https://claude.ai/artifact/UEvQHeE62R6wpowLNwfVjD ，用户选定的是 **v1**。

## 6. 接手后建议的第一步

1. `git clone` pintu-nyc，`node tests/run.js`，用 Playwright 打开线上站走一遍（建房间 → 加 3 个人如 Myrtle-Wyckoff / 72 St / Astoria-Ditmars Blvd → Find meetup spots → Meet here → Pick food → 切几个分类 → Night out）。
2. 向用户要 Vercel 构建报错的那一行（或请他把 Vercel 项目的 Build & Output Settings 截图），修好 `api/` 构建问题。
3. 等用户把 `GOOGLE_PLACES_KEY` 填进 Vercel，上线 Google 照片并线上验收。
4. 让用户按 `supabase/LOCKDOWN_STEPS.md` 跑 002a → 部署 → 两台设备实测 → 跑 002b（B）。
