# 进度日志

按时间顺序追加，不改写旧记录。每条记录：日期 / 决定 / 修改 / 验证 / 下一步。

---

## 2026-11-27 · 第 1 轮：仓库初始化

- **决定**：目录原为空且非 Git 仓库，已 `git init -b main`。采用无构建静态站 + 无依赖 Node 抓取脚本，部署 `site/` 到 GitHub Pages。
- **修改**：新增 `CLAUDE.md`（会话约定）、`docs/PROGRESS.md`（本日志）。
- **验证**：无（仅文档）。
- **下一步**：调研 Wonderfruit 官方排期来源，写抓取脚本，再做页面与 PWA。

## 2026-11-27 · 第 2 轮：抓取脚本 + PWA + 部署配置

- **决定**
  - 数据源：`https://www.wonderfruit.co/directory`（官方 Astro 页，约 31 MB），解析 `<astro-island DirectoryList props>` 里的 Storyblok 数据（684 条目 / 1286 场次 / 63 场地）。`/schedule` 是登录后的个人日程，不可用。
  - 源时间是无时区的曼谷本地字符串；保存为带 `+07:00` 的 ISO。源数据有怪癖：`16:00 → 同日 00:00` 表示当晚午夜，脚本对 end ≤ start 一律加一天。凌晨 6 点前开始的场次归入前一节日日（`day` 字段）。
  - 场次类型：`set`（演出/活动）、`bookable`（需预约）、`hours`（餐饮、装置等开放时间，列表默认隐藏，可勾选显示；搜索时始终包含）。
  - 简介只有官方英文原文（官方无中文），界面中英切换；中文模式标注“简介为官方英文原文”。
  - SW 在 install 时就预缓存全部资源（含 0.8 MB 数据），“下载离线指南”按钮用 `cache: reload` 重新拉取并显示状态；数据走 stale-while-revalidate，只有 `sourceUpdatedAt`/数量变化才弹“有新数据”横幅。图片不预缓存，看过才缓存（上限 250 张）。
  - 单个 GitHub Actions 工作流负责抓取 + 部署（GITHUB_TOKEN 推送不会触发其他工作流，所以不拆分）；只在节目内容变化时提交（忽略 fetchedAt）。
- **修改**：`scripts/fetch-schedule.mjs`、`scripts/make-icons.mjs`、`site/`（index.html、app.js、style.css、sw.js、manifest、i18n/zh|en.json、icons/、data/schedule.json）、`tests/offline-test.mjs`、`.github/workflows/pages.yml`、`README.md`、`LICENSE`、`.gitignore`。
- **验证（实测）**
  - 抓取：实网运行成功（1.6 s）。故意喂坏页面 / 不存在文件 → 退出码 1，`schedule.json` 哈希不变。
  - 离线端到端（`tests/offline-test.mjs`，本机 Chrome 无头，390×844 移动视口，持久化 profile，站点挂在子路径模拟 Pages）：联网首次打开 → 点下载 → 关闭浏览器 → **停掉 HTTP 服务器并设离线** → 重新打开：10/10 通过。包括：列表渲染、中→英→中切换、跨午夜演出显示（TIN 22:30–00:30 次日）、午夜后场次归入前一晚（CHIDA 12/4 00:00 列在 12/3 “午夜之后”下）、打开此前从未点过的艺人简介（CHIDA）、详情页离线切换语言。截图在 `.test-shots/`（已 gitignore）。
  - 发现并修复：首次访问时页面尚未被 SW 控制，下载按钮会失败 → `swCall` 回退到 `serviceWorker.ready.active`。
- **未验证**
  - 真机 iOS Safari / Android Chrome 的“添加到主屏幕”与桌面图标离线启动（iOS 桌面应用缓存与 Safari 分开，README 已说明需从桌面图标打开一次再下载）。
  - GitHub Actions 工作流与 Pages 实际部署（尚未推到 GitHub）。
  - “有新数据”横幅（需要真实数据变化）；抓取脚本的“数据骤减 >50% 拒绝覆盖”分支；暗色模式外观；图片离线缓存。
- **下一步**
  1. 用户确认后做首次 `git commit`，在 GitHub 建仓库并推送，Settings → Pages 选 GitHub Actions，手动运行一次工作流。
  2. 用真机按 README 安装并断网复测，把结果补进日志。
  3. 节日前几天（12/1–12/3）多跑几次抓取，留意官方改版导致解析失败。

## 2026-11-27 · 第 3 轮：提交、推送、Cloudflare Pages 上线

- **决定**
  - 托管改用 Cloudflare Pages（连接 GitHub，推送 `main` 自动发布；无构建命令，输出目录 `site`，不做预览部署）。项目名 `wonderfruit-offline-map`，账号 zhangyc827@gmail.com，通过 wrangler OAuth token 调 API 创建。
  - 删除 GitHub Pages 部署工作流，改为 `.github/workflows/update-schedule.yml`：每 6 小时抓取，节目有变化才提交；Cloudflare 随推送自动重新发布。
  - 公开仓库：https://github.com/Korbin09/Wonderfruit-Offline-Map ；站点：https://wonderfruit-offline-map.pages.dev/
- **修改**
  - 修复上线后发现的严重问题：Cloudflare Pages 把 `/index.html` 308 重定向到 `/`，SW 缓存了重定向响应，导航时浏览器拒绝使用 → 断网重新打开 `ERR_FAILED`。现在只缓存 `./`，并且缓存前把响应重新包装。SW `VERSION` 升到 v3。
  - `tests/offline-test.mjs` 支持 `SITE_URL=` 对线上站点测试（此时只靠浏览器离线模式断网）。
  - README / CLAUDE.md 的部署说明改为 Cloudflare Pages。
- **验证（实测）**
  - 线上旧版（v2）离线测试：断网重新打开报 `ERR_FAILED`，问题复现。
  - 线上新版（v3，提交 adee0d1）：`SITE_URL=https://wonderfruit-offline-map.pages.dev/` 离线测试 10/10 通过；首次访问时顶部下载提示正常出现。本地测试同样 10/10。
  - Git 同步：推送 adee0d1 后 Cloudflare 自动部署成功（触发来源 `github:push`）。
  - 手动运行 update-schedule 工作流：成功；官方数据从 684 增至 686 条目，自动提交 b8a9b32，Cloudflare 自动部署，线上 `counts` 已是 686/1287。
- **未验证**：iOS / Android 真机添加到桌面并断网启动；定时触发（cron）本身尚未等到；“有新数据”横幅。
- **下一步**
  1. 用真机打开 https://wonderfruit-offline-map.pages.dev/ ，添加到桌面，从桌面图标联网打开一次并下载，然后断网复测，结果补进日志。
  2. 需要自定义域名时，在 Cloudflare Pages 项目 → Custom domains 添加。
  3. 12/1–12/3 留意定时抓取是否成功（Actions 页面出现失败就说明官方改版了）。

## 2026-11-27 · 第 4 轮：第二版界面（时间轴、中英简介、Sage/Jost、保存到桌面）

- **决定**
  - 灵动岛遮挡：去掉 `viewport-fit=cover`，iOS 状态栏样式改为 `default`，由浏览器保证页面不进入刘海/灵动岛区域（比依赖 `env(safe-area-inset-top)` 更稳）。
  - 中文简介：环境里没有 `ANTHROPIC_API_KEY`，本轮用 10 个子代理分块翻译全部 650 篇（另 36 条官方无简介）。存到 `site/data/bios-zh.json`，每条带英文原文哈希 `h`。工作流每次运行 `prune` 删除原文已变的译文（避免显示过期中文）；仓库配置 `ANTHROPIC_API_KEY` secret 后会自动 `api` 翻译新简介，否则新条目只显示英文。中文界面中文在上、英文在下；英文界面反之。
  - 时间轴有两种视图。
    - “全部舞台”是议程式中轴：同一时刻开始的活动分列轴的左右两侧，单个活动左右交替。全场同时进行的活动最多 38 个，等比例布局放不下。
    - 选定单个舞台时按时长等比例显示：重叠活动分泳道放在轴的左右，超过 1 小时的空档折叠，有“当前”红线。超过 4 条泳道时退回议程式。
    - 舞台改为头部的横向标签（按当天场次数排序），不再用下拉框。
  - 头像：96px webp 缩略图下载到 `site/avatars/`（同源，约 1.2 MB 实际传输），不直接缓存 storyblok 的跨域图片（不透明响应在 Chrome 会占巨额配额）。SW 用单独的 `wf-avatars` 缓存（不随版本清空），“下载离线指南”时补齐；缺图回退为首字母。
  - 视觉：Sage Green 配色（`style.css` 顶部变量，含暗色）、自托管 Jost（latin + latin-ext，OFL），中文回退苹方/Noto；图标改为 sage 配色。
  - 页脚“保存到手机桌面”：Android/Chrome 用 `beforeinstallprompt` 直接安装，iOS 及其他浏览器弹出步骤说明；已从桌面打开时显示“已在桌面打开”。
- **修改**：`site/app.js`（重写）、`site/style.css`（重写）、`site/index.html`、`site/sw.js`（v4：字体、bios-zh、头像索引进核心缓存；头像单独缓存）、`site/i18n/*.json`、`site/manifest.webmanifest`、`site/icons/*`、`scripts/make-icons.mjs`；新增 `scripts/translate-bios.mjs`、`scripts/fetch-avatars.mjs`、`site/data/bios-zh.json`、`site/avatars/`（686 张 + index.json）、`site/fonts/`；工作流加入头像、prune、可选翻译步骤，并改为 `site/` 下有任何变化才提交；`tests/offline-test.mjs` 适配新 DOM，增加头像、单舞台时间轴和简介顺序的检查；README、CLAUDE.md 已同步。提交 ef6c7e0。
- **验证（实测）**
  - 本地与线上（https://wonderfruit-offline-map.pages.dev/ ，v4）离线测试均 **12/12 通过**：下载约 2.5 MB → 关闭 → 断网重开 → 时间轴渲染、头像从缓存加载、中英切换、跨午夜（TIN 22:30–00:30 次日）、午夜后归前一晚（CHIDA）、单舞台时间轴（The Quarry）、此前未打开的简介中文在上英文在下、切英文后英文在上。
  - 390×844 截图人工检查：全部舞台与单舞台时间轴、详情页、安装说明弹窗、英文长标题省略显示。
  - 手动运行工作流：抓取成功，节目未变、未提交；头像 0 新增，prune 0。
  - 翻译抽查 3 条质量正常；650 条都含中文，段落数与原文一致。
- **未验证**
  - 真机 iOS：灵动岛不再遮挡（推断应已解决，未在真机看过）、安装说明的措辞是否与当前 iOS 菜单一致。
  - Android 上 `beforeinstallprompt` 直接安装。
  - 已安装 v3 的手机升级到 v4 的过程（理论上下次联网打开时 SW 自动更新）。
  - 暗色模式实际观感。
  - 同一条目官方换图后，头像缓存不会刷新（`wf-avatars` 按 URL 缓存），属已知小问题。
- **下一步**
  1. 用户在 iPhone 上删除旧桌面图标后重新添加，确认灵动岛、时间轴、简介和离线下载都正常。
  2. 如需新简介自动翻译：在 GitHub 仓库 Settings → Secrets 添加 `ANTHROPIC_API_KEY`。
  3. 根据真机反馈调整卡片密度或字号；12/1–12/3 继续关注定时抓取。

## 2026-11-28 · 第 5 轮：地图 ⇄ 日程互跳、现在/30 分钟后、我的下一站与撞场对比

- **决定**
  - 舞台坐标直接用官网 Storyblok 的 `related_venue.content.venue[0]`（中心点 63/63，多边形 30 个），随 `fetch-schedule.mjs` 一起抓取，存进 `venues[vid]`（`lat/lon/poly`, `geo:"official"`）。日程与地图共用原有的 venue id 作为 `venueId`。官方缺坐标时才读 `scripts/venue-geo-manual.json`（目前为空 `{}`），未核实位置不填。
  - 底图：不用瓦片（瓦片缓存有许可和体积问题），用 Overpass 取 OSM 矢量摘录（道路、水体、林地、球场），简化后约 13 KB，存 `site/data/basemap.json`，SVG 绘制；ODbL，地图右下角署名“© OpenStreetMap 贡献者”。
  - 时间模型（`site/map.js`）
    - 统一用 `+07:00` ISO 解析出的绝对毫秒数，节日日以 06:00 为界。
    - 未公布结束时间：按同舞台下一场开始时间推算，最多 3 小时，显示“结束时间未公布”。
    - 空档显示“空档 · 下一场 N 后”；活动开始前显示“尚未开始”，当天场次全部结束后显示“今日已结束”。
    - “选时间”中 06:00 前的时刻算作次日凌晨。
  - 收藏仍按艺人存储。“我的下一站”取结束时间晚于所选时刻的收藏场次，最多 5 站，在地图上编号并连线。撞场只在不同艺人的演出（不含开放时段）之间计算，显示实际重叠分钟。“并排看简介”页可切换中文/英文。
  - 新增底部“日程 / 地图”标签；路由：`#map`、`#map/<venueId>`、`#cmp/<a>/<b>`。
- **修改**
  - 新增：`site/map.js`、`site/data/basemap.json`、`scripts/build-basemap.mjs`、`scripts/venue-geo-manual.json`、`tests/map-test.mjs`。
  - 修改：
    - `scripts/fetch-schedule.mjs`（坐标）、`site/data/schedule.json`；
    - `site/app.js`：舞台名按钮、撞场标签、路由、标签栏，`h()` 深度展开；
    - `site/index.html`、`site/style.css`、`site/i18n/*.json`；
    - `site/sw.js`：v5，缓存 map.js 和 basemap；
    - `tests/offline-test.mjs`：加入地图检查；
    - README、CLAUDE.md。
  - 提交 754c173。
- **验证（实测）**
  - `tests/map-test.mjs` 本地 **22/22 通过**（假时钟，Playwright + Chrome，390×844 触屏）。覆盖：
    - 日程点舞台名后地图居中并高亮；
    - 23:50 面板显示当前艺人、剩余时间、下一场和简介；
    - “30 分钟后”切到 00:20（Taste of Wonder：lomoroom 22:00–00:00 → INGING 00:00），带“午夜后”标记；选时间；
    - 地图 → 日程按钮，舞台摘要链接回地图；
    - 直接点地图标记；空档文案；注入的未公布结束时间；
    - 撞场：JAV/ × Krit Su，显示“撞场 60′”；下一站编号；并排对比的重叠分钟和中英切换；
    - 已结束的收藏从下一站移除；无页面报错。
  - `tests/offline-test.mjs` 本地和线上（https://wonderfruit-offline-map.pages.dev/ ，v5）均 **15/15 通过**：下载 2.6 MB → 关闭 → 停服务器并断网 → 重开。新增三项均通过：
    - 地图和 OSM 底图正常渲染；
    - 点开此前从未打开的舞台 Moonlight Lounge，显示名称和下一场；
    - 断网时重新载入 `#map/<另一舞台>`（FiELDWORK），面板正常显示。
  - 截图人工检查：地图、00:20、下一站、撞场对比。发现长舞台名会把状态标签挤到第二行，已改为单行布局（之后 22/22 复测通过，没有再截图确认）。
- **未验证**
  - iOS/Android 真机上的触控、双指缩放和桌面 PWA。
  - 舞台位置是否与现场一致（官方地图数据，未实地核实）。
  - 底部标签栏附近的标记在真机上是否会被触控纠偏“吸”到标签上（Chrome 测试中会，测试已避开该区域）。
  - Overpass 实时查询：本轮返回 504，底图用的是同一查询稍早保存的结果。
  - 暗色模式下的地图配色。
- **下一步**
  1. 真机打开线上站，测地图拖动/缩放、点舞台、下一站，确认标签栏附近的舞台好点；必要时给地图底部留出余量。
  2. 现场如发现位置偏差，在 `scripts/venue-geo-manual.json` 中补充（目前只对官方缺失的舞台生效；如需覆盖官方坐标，要改 `applyManualGeo`）。
  3. 节日期间（12/3–12/7）留意定时抓取；可以偶尔重跑 `node scripts/build-basemap.mjs` 更新底图。

## 2026-11-28 · 第 6 轮：地图按官方地图重绘、简介跟随语言、底部标签栏

**决定**
- 底图放弃 OSM，改为参照官方节日地图（https://wonderfruit.co/2026/map ，大图 Map-2026-for-WEB-Nov9.jpg）简化重绘：用户认为原地图太抽象，选择“官方节日地图（参照重画）”。陆地/湖/树林/道路停车场由 OpenCV 自动描边（`scripts/sitemap/trace.py`，开发用，不进项目依赖），步道、露营区、出入口和 35 个舞台控制点为手工标注（`scripts/sitemap/trace.json`，1600 px 宽像素坐标）。
- 配准：`build-basemap.mjs` 用控制点对照官网舞台经纬度做最小二乘仿射（RMS 13.8 m，最大 30 m），再加高斯加权残差的局部校正（RMS 7.5 m），让舞台标记落在官方图上对应位置；舞台坐标本身仍是官网数据，不被改动。
- 舞台分级：set ≥ 11 场为主舞台（总是显示名字），set ≥ 4 或场次 ≥ 20 为二级（放大显示），其余小圆点；标签做近似碰撞隐藏（选中/下一站 > 演出中 > 主舞台 > 其他）。舞台多边形只在选中时显示。名称去掉赞助/作者/泰文后缀。
- 简介跟随界面语言：中文界面显示中文 + 折叠的“查看英文原文”，无译文时显示英文；英文界面只显示英文。撞场对比页去掉了单独的语言切换。
- 底部标签栏改为悬浮胶囊（高 2.6rem），独立 PWA 模式下离底至少 22px 避开 iPhone 主屏指示条（未用 viewport-fit=cover，safe-area 为 0，所以用固定间距）。

**修改文件**：`scripts/sitemap/trace.py`、`scripts/sitemap/trace.json`（新）、`scripts/build-basemap.mjs`（重写）、`site/data/basemap.json`（约 30 KB）、`site/map.js`、`site/app.js`（`bioView`）、`site/style.css`、`site/i18n/*.json`（`mapSrc`、`showOriginal`、`geoNote`，删 `osm`）、`site/sw.js`（v6）、`tests/offline-test.mjs`、`tests/map-test.mjs`、README、CLAUDE.md。提交 cef43cf，已推送。

**验证**
- 本地 map-test 22/22、offline-test 15/15；线上（v6）offline-test 15/15。
- 截图目测：地图浅色/深色、缩放各级、简介页、标签栏（Playwright 390×844）。
- 未验证：真机 iPhone 主屏 PWA 下标签栏与主屏指示条的实际间距；手工步道走向只与官方图大致吻合（误差约十几到几十米），未实地核对；官方地图重绘的授权（已注明来源与版权归属，未取得官方许可）。

**下一步**
- 真机检查标签栏和地图手势；如官方更新地图（文件名带日期），重新下载大图跑 trace.py 并核对控制点。
- 可继续细化步道（`trace.json` 的 `paths`），或补充厕所/医疗点等官方图标注。

## 2026-11-28 · 第 7 轮：细化步道、标出厕所和医疗点

**决定**
- 厕所、医疗点用模板匹配从官方大图自动找（各取一个已知图标做模板，多尺度 + 非极大值抑制），比手点更全也可复现：厕所 15 个、医疗点 5 个，叠图目测全部对上。官方图上的 “Thai Medic” 是理疗摊位，不算医疗点。
- 步道：手画折线加密后，沿法线 ±7 px 找“亮且不饱和”的像素（官方图上的浅色小路），平滑后简化；新增通往 Living Village / Creature Stage 的北侧步道。
- 地图上用固定屏幕大小的符号画：蓝底 “WC”、白底红十字，不可点击，图例里加了这两项；全场缩略视图（z0）隐藏厕所。
- 修复：标签防重叠的 `.hid` 被更具体的显示规则盖过（加 `!important`）；来源说明移到地图左上角，避免被两行图例遮住。

**修改文件**：`scripts/sitemap/icons.py`（新，开发用）、`scripts/sitemap/trace.json`（`pois`、吸附后的 `paths`）、`scripts/build-basemap.mjs`（输出 `pois`）、`site/data/basemap.json`（约 32 KB）、`site/map.js`、`site/style.css`、`site/i18n/*.json`（`legendWc`、`legendMed`）、`site/sw.js`（v7）、`tests/offline-test.mjs`（新增设施检查）、README。提交 5a8b1ec，已推送。

**验证**
- 本地 offline-test 16/16、map-test 22/22；线上（v7）offline-test 16/16。
- 截图目测浅色/深色、z1/z2：图标位置与官方图一致，标签不再互相压。
- 未验证：设施位置是否与现场一致（只与官方图比对过）；步道吸附在树林遮挡处可能仍有十几米偏差；真机 iPhone 标签栏间距仍未测。

**下一步**
- 真机检查；官方若更新地图，重新跑 `trace.py` 和 `icons.py`（必要时调整 `icons.py` 里模板图标的位置）。
- 可选：用同样方法标出饮水点、ATM、信息帐篷等。

## 2026-11-28 · 第 8 轮：饮水点、ATM、信息帐篷

- 决定：
  - 三类新设施和厕所/医疗点用同一套方法：`icons.py` 在官方大图上做模板匹配找出来。阈值 0.75，结果 11 个饮水点、3 台 ATM、1 个信息帐篷，叠图逐个核对过。降到 0.55 也没有漏检的饮水点和 ATM；信息帐篷在低阈值下多出的两个候选是误检。
  - 官方图上的“฿”图标（代币/现金点）用户没提，没有标。
  - 地图内的状态图例原本就有两行，再加设施会挤占地图，所以把设施图例移到地图下方，单独一行（`.fkey`，用和地图上一样的 SVG 小符号）。
  - 显示规则：缩到最小（z0）时隐藏厕所和饮水点，ATM、信息帐篷、医疗点一直显示。
- 文件：
  - `scripts/sitemap/icons.py`：新增 water/atm/info 种子；`scripts/sitemap/trace.json` 的 pois。
  - `site/data/basemap.json`：共 35 个设施。
  - `site/map.js`：`POI_SYM`/`POI_KEY` 按种类画符号；新增 `facilityKey()`。
  - `site/style.css`：新增 `.poi-water/.poi-atm/.poi-info` 和 `.fkey`。
  - `site/i18n/*.json`：新增 legendWater/legendAtm/legendInfo。
  - `site/sw.js`：VERSION 升到 v8。
  - README；`tests/offline-test.mjs` 的设施检查（各类数量 + 图例 5 项）。
- 验证：
  - 本地 offline-test 16/16，map-test 22/22。
  - 线上确认 v8 后跑 offline-test 16/16。
  - 截图检查过浅色模式各缩放级别。
  - 深色模式下新符号的观感未逐一查看。
  - 设施位置只和官方地图对照过，未实地核实。
- 下一步：可考虑把代币/现金点（฿）也标上；ATM 和信息帐篷在主入口处有轻微重叠，可加一点偏移。

## 2026-11-28 · 第 9 轮：接入 GA4（经 GTM）

- 决定：
  - 只放 GTM 代码（GTM-53VLJSLD），不再单独放 gtag.js。原因：已发布的 GTM 容器里已经有 GA4 Google 代码 G-FGF01HX8ZP（下载 gtm.js 确认过），再单独放会重复计数。
  - 代码在 `<head>` 最前面，但 `localhost`/127.0.0.1 和自动化浏览器（`navigator.webdriver`）里不加载。原因：本地预览和 Playwright 测试（包括跑线上的测试）不应该算成访问量。
  - 不加 `<noscript>` iframe，因为整个站离不开 JS。
  - sw.js 不拦截跨域的 GTM/GA 请求，所以断网时这些请求只是失败，不影响页面。
  - 没有加 Cookie 同意弹窗。如需面向欧盟等地区合规，可以在 GTM 里配置 Consent Mode 或另行处理。
- 文件：
  - `site/index.html`：加入 GTM 代码。
  - `site/sw.js`：VERSION 升到 v9。
  - `README.md`：加了一段统计说明。
- 验证：
  - 本地 offline-test 16/16，map-test 22/22。
  - 线上 v9 后 offline-test 16/16。
  - 线上用伪装成非自动化的浏览器打开首页：gtm.js 返回 200，发出 1 条 GA4 请求（tid=G-FGF01HX8ZP，page_view）；这条请求被拦截，没有计入统计。
  - GA4 后台实时报告未查看，未验证。
  - 切换 `#map` 等哈希路由时是否算成新的页面浏览，取决于 GA4 增强型衡量设置，未验证。
- 下一步：在 GA4 实时报告里确认能看到访问；如果需要统计“下载离线指南”“打开地图”等操作，可以在 app.js 里用 `dataLayer.push({event:…})` 发事件，再在 GTM 里配置对应的 GA4 事件代码。

## 2026-11-29 · 第 10 轮：公开仓库防他人改动（只做了检查，没改设置）

- 检查结果：
  - 仓库是公开的，协作者只有 Korbin09 本人，所以别人推不了代码。
  - main 没有分支保护。
  - 自动更新排期的工作流只由定时任务和手动运行触发，不会被别人的 PR 触发；工作流默认权限是只读。
- 建议用户在 GitHub 上做的设置：
  - Settings → General → Features：关闭 Pull requests，或改为 “Collaborators only”。这是 GitHub 2026-02 推出的设置。
  - 视情况加一条 main 规则集：禁止强推和删除分支。
  - Cloudflare Pages：只允许生产分支 main 发布，预览部署设为 None。
- 修改：无代码改动。
- 验证：以上设置都还没在 GitHub 和 Cloudflare 上实际修改，未验证。
- 下一步：等用户确认后，可以用 gh 给 main 加规则集。

## 2026-11-29 · 第 11 轮：单舞台日程在手机上重叠/截断

- 复现：手机宽度 390 px，逐个扫了每天每个舞台的单舞台视图（未开“显示开放时段”的情况）。
  - 问题视图 61 个，内容被截断的卡片 157 张。
  - 原因 1：卡片高度按时长固定（1.5 px/分钟），内容超出的部分被 `overflow:hidden` 截掉。
  - 原因 2：同时段的活动并排分列，每张卡片只有 77 px 宽，名字、时间、标签都显示不全。例如 12/4 Medicinal Plant Village、12/6 Ziggurat。
  - 用户的三张截图在 ~/Downloads，读取权限受限，没有看到。是按用户的文字描述复现的。
- 决定：单舞台视图不再按时长等比例排版，改成紧凑列表 `stageList()`。原因：等比例布局在手机上做不到“同时段并排”又“信息完整”，用户要求更紧凑。新列表：
  - 左列显示起止时间（跨午夜时标“次日”），右侧是整行宽的卡片。
  - 时间重叠的活动归为一组，组头写“N 项时间重叠”，左侧有竖线。
  - 超过 60 分钟的空档显示“· · ·”。
  - 有“午夜之后”分隔。
  - 当前没有进行中的场次时，插入一条“现在 HH:MM”线；进行中的场次本身照旧高亮。
  - 全天/无结束时间的条目仍用 agenda 显示在上方。
  - “全部舞台”的 agenda 视图没有改。
  - 地图面板里已有 `.srow` 这个类名，所以新列表的类名用 `.lrow/.ltime`。
- 文件：
  - `site/app.js`：`proportional()` 换成 `stageList()`；`card()` 新增 `noTime` 参数；删除 PX/MIN_H/GAP_PX/MAX_LANES。
  - `site/style.css`：新增紧凑列表样式（替换掉 `.tl.prop` 样式）。
  - `site/i18n/*.json`：新增 overlapN、nowAt。
  - `site/sw.js`：VERSION 升到 v10。
  - 两个测试的选择器；README。
- 验证：
  - 重新扫描所有日期和舞台，包括开/关“显示开放时段”两种情况：截断或重叠的视图为 0。
  - 本地 offline-test 16/16，map-test 22/22；线上 v10 后 offline-test 16/16。
  - 截图检查过浅色模式；也检查过深色模式加假时钟下的“现在”线和午夜分隔。
  - 真机未验证。
  - 扫描脚本在 /tmp/wfrepro/scan.mjs，没有放进仓库。
- 下一步：
  - 修复收藏 bug：同一活动有多个场次时，收藏一次会把所有场次都收进去。原因是收藏按艺人/活动 id（`s.a`）存，应该改成按场次存，并迁移已有的收藏。
  - 可以考虑把“单舞台卡片不截断”的检查加进测试。

## 2026-11-29 · 第 12 轮：舞台 × 时间总表

- 决定：
  - 时间轴上方加“时间轴 / 总表”切换（`#mode`，选择存在 localStorage 的 `mode`）。总表横轴是舞台、纵轴是时间（1.6 px/分钟），显示当天全部舞台，忽略“选中的舞台”，并隐藏舞台筛选条；分类、收藏、开放时段这几个筛选仍然生效。搜索时不显示切换按钮，照旧用 agenda。
  - 总表是一个可以上下左右滚动的框，高度按顶栏和底部标签栏计算（`sizeGrid`）。舞台名一行固定在上方，时间刻度一列固定在左侧。
  - 列顺序：音乐类活动多的舞台排前面，其次按活动数，再按名称。原因：按活动数排序时，第一列会是工作坊很多的 Medicinal Plant Village。
  - 同一舞台内时间重叠的活动按“重叠组”分栏。一个舞台的列宽 = 当天最多同时重叠数 × 100 px；不和别的活动重叠的场次占满整列宽度。
  - 每格最小高度 40 px（约 25 分钟）。名字的行数按格子高度计算（line-clamp），保证不出现被切掉半行的文字。
  - 开放时段和全天条目画成舞台列里的浅色背景带（只在勾选“显示开放时段”时出现）。
  - 进行中的场次红框，已收藏的左边有黄条；“现在”画成红线加时间标签，红线在格子后面，不压住文字。
  - 每分钟自动刷新时保留滚动位置；首次打开时自动滚到“现在”前约 50 分钟。
  - 总表的时间范围最晚截到次日中午。原因：官方数据里 Scent Post Office 12/5 场的结束时间是 2027-01-06（疑似年份写错），如果不截断，表会被拉到 7 万多 px 高。这个数据错误没有改，单舞台列表里该条目会显示“16:00–05:00”。
- 文件：
  - `site/index.html`：新增 `.listbar` 和 `#mode`。
  - `site/app.js`：新增 `gridView()`、`setMode()`、`sizeGrid()`；`filtered(allVenues)`；`renderList` 支持总表。
  - `site/style.css`：新增总表样式和 `.listbar`。
  - `site/i18n/*.json`：新增 modeList、modeGrid、gridStages。
  - `site/sw.js`：VERSION 升到 v11。
  - `tests/offline-test.mjs`：新增断网时的总表检查（格子数、列数、无截断、筛选条隐藏）。
  - README。
- 验证：
  - 本地 offline-test 17/17，map-test 22/22；线上 v11 后 offline-test 17/17。
  - 截图检查过：浅色/深色模式，假时钟 12/5 21:10 的夜间视图；12/4 13:30 开着开放时段时 Medicinal Plant Village 三栏重叠的情况。
  - 真机上的滑动手感（框内滚动和整页滚动嵌套）未验证。
  - 英文界面下的总表只看了按钮文案，没有截图，未验证。
- 下一步：
  - 修复收藏按场次存（第 11 轮已记录）。
  - 可以考虑在总表里加缩放，或者“只看音乐舞台”。
  - 可以考虑在抓取脚本里校验结束时间是否异常（比如超过开始时间 24 小时）。

## 2026-11-29 · 第 13 轮：Scent Post Office 时间修正、总表截到 5 点、按场次收藏

- 决定：
  - **官方结束日期错误**：抓取脚本 `normaliseTimes` 新增规则：时长超过 24 小时的场次，保留结束的钟点，把它放到开始之后的第一个该时刻。全量数据里只有 Scent Post Office 两场命中：12/4 16:00 场原来结束在 12/6 05:00，12/5 场原来结束在 2027-01-06 05:00，现在都改为次日 05:00。规则写在脚本里，定时抓取不会把错误数据写回来；现有的 `schedule.json` 也按同样规则改了这两条。
  - **总表结束时间**：截到次日 05:00，原来是到次日中午。例外：如果当天有 05:00–06:00 之间开始的场次（日出场，例如 12/4 Salin 05:15、12/5 Paradise Bangkok / Xiaolin 05:00），延到 06:00（节日日分界），否则这些场次在总表里看不到。实际效果：12/3 和 12/6 到 05:00，12/4 和 12/5 到 06:00。
  - **按场次收藏**：localStorage `wf.favs` 里存 `艺人id@开始时间ISO`。旧数据是纯艺人 id，`loadData` 后由 `migrateFavs()` 自动转换：有演出场次的转成全部演出场次（不含开放时段，和原来“下一站”的口径一致），只有开放时段的转成全部开放时段。用户之后可以逐场取消。
    - 详情页头部的星标去掉了，改为每个场次一个星标。对比页的星标对应参与比较的那一场。
    - 撞场、只看收藏、下一站（myNext）、总表收藏黄条都按场次判断。下一站现在也会显示收藏的开放时段场次，因为这是用户自己点的。
    - 已知限制：官方如果改了某场的开始时间，这一场的收藏会失效（键对不上）。
- 文件：
  - `scripts/fetch-schedule.mjs`、`site/data/schedule.json`（两条结束时间）。
  - `site/app.js`：favKey、isFav、starBtn(s)、toggleFav、migrateFavs，详情页每场星标，总表截止时间。
  - `site/map.js`：clashMap、clashesOf、myNext、noFavs 判断、对比页星标。
  - `site/style.css`：`.sess li .star`。
  - `site/sw.js` 升到 v13。
  - `tests/map-test.mjs`：新增第 5 节（只收藏一场时其他场次不亮；旧艺人收藏迁移成各场次）。
  - README。
- 验证：
  - 本地 map-test 25/25（第 4 节用旧格式艺人 id 作为初始收藏，同时验证了迁移后撞场、下一站、对比仍然正确），offline-test 17/17。
  - 脚本检查：总表最后的刻度 12/3 和 12/6 为 05:00，12/4 和 12/5 为 06:00；Scent Post Office 在总表里显示 16:00–05:00。
  - 详情页截图：4 个场次各有星标，只点亮了第 2 场。
  - 未验证：真机上从旧版本升级后的迁移（逻辑和测试里一样，但没在手机上实际试过）。
- 下一步：
  - 可选：官方改了开始时间时，按“同艺人同舞台同日”把收藏迁移过去。
  - 真机检查总表的滑动体验。

## 2026-11-30 · 第 14 轮：总表容器、总表内收藏、补回“餐饮”分类

- 决定：
  - **餐饮分类**：用户反馈“餐饮”筛选下完全没有内容。核对官网 directory 原始数据后发现，官网有顶级分类 `artist-categories/food-drink`（Food & Drink），下面有 culinary-experiences 子类：Culinary Workshop、Tasting、Chef's Table、Restaurant。抓取脚本的 `CATEGORY_MAP` 漏了 `food-drink`，原来归到 food 的只有 food-vendor 和 bars，而这些条目全是开放时段，不勾“含开放时间”就看不到。
    - 已补上 `food-drink → food`，并把 culinary-experiences 子类名作为类型标签。
    - 重新抓取后，餐饮类有 24 场演出类（set）和 68 场需预约，原来是 0；开放时段 299 条。条目数和场次数不变（697 / 1317）。
    - 官网还有 `retail`（零售：服装、饰品、纹身等），没有映射成单独分类，用户没有要求。
  - **总表容器**：
    - `.gwrap` 限宽 60rem 并居中。
    - 高度改为“从框顶到底部标签栏上沿”，计算方式是 `getBoundingClientRect().top + scrollY`。不再用视口高度减顶栏：原来的框底部超出屏幕，而框内滚动又被 overscroll-contain 截住，所以手机和电脑上都看不到 5 点那一段。
    - `sizeGrid` 放到 `renderList` 末尾（等顶栏筛选条隐藏、摘要更新之后），并在 rAF 和 `document.fonts.ready` 后各再算一次，因为 Jost 字体加载后上方内容的高度会变。
  - **总表时间块收藏**：每个 `.gev` 右上角有星标，按场次收藏，点击不会跳转详情。
- 文件：
  - `scripts/fetch-schedule.mjs`、`site/data/schedule.json`（重新抓取）。
  - `site/app.js`：gridView 星标，sizeGrid 计算方式和调用时机。
  - `site/style.css`：`.gwrap` 限宽，`.gev .star`。
  - `site/sw.js` 升到 v14。
  - `tests/offline-test.mjs`：总表检查加上“框底不超过标签栏、每格有星标”，新增“总表内点星只收藏一场”。
  - README。
- 验证：
  - 本地 offline-test 18/18，map-test 25/25。
  - 截图（390×844 手机、1366×800 电脑）：页面不滚动时总表框完整在标签栏之上，框内能滚到 06:00 和 05:00 刻度，星标显示正常。
  - Scent Post Office 重新抓取后仍是次日 05:00，修正规则生效。
  - 未验证：真机 Safari 和 Chrome；英文界面下的总表。
- 下一步：
  - 可选：增加“零售”分类。
  - 真机检查总表在框内滑动的手感。

## 2026-11-30 · 第 15 轮：总表左右铺满屏幕

- 决定：按用户要求，总表框左右拉到屏幕边缘，高度计算不变。去掉 60rem 限宽和圆角，`margin-inline: -.75rem` 抵消 `#timeline` 的左右内边距，只保留上下边框。电脑端也铺满全宽。
- 文件：`site/style.css`（`.gwrap`）、`site/sw.js` 升到 v15。
- 验证：
  - 截图：390 宽手机上框是 0–390px，1366 宽电脑上是 0–1366px；高度和上一轮相同（手机 438px），框底在标签栏之上；页面没有横向滚动。
  - 本地 offline-test 18/18，map-test 25/25。
  - 未验证：真机。
- 下一步：同第 14 轮。

## 2026-11-30 · 第 16 轮：删页脚 GitHub 链接 + SEO

- 决定：
  - 页脚的 GitHub 链接暂时删除，免责声明保留。README 里的仓库说明不变。
  - SEO 以英文为主、中文为辅。原因：目标关键词是 “wonderfruit timetable” 一类英文词，而且 Googlebot 用 en-US 渲染，app 会切到英文界面。
    - `<html lang>` 默认改为 en，JS 仍按界面语言改写。
    - 静态 `<title>` / description / keywords 中英混合。
    - JS 设置的 `document.title` 改用新键 `docTitle`（en：“Wonderfruit 2026 Timetable & Offline Map · Set Times, Lineup Schedule”）。
    - 英文 h1 从 “Offline Guide” 改为 “Wonderfruit 2026 Timetable”，中文 h1 不变。
  - `index.html` 新增：canonical、robots meta、Open Graph 和 Twitter 卡片（图用 icon-512，暂时没有专门的 1200×630 分享图）、JSON-LD。JSON-LD 包含 WebSite、WebApplication（about 指向 Wonderfruit 2026 Event：12/3–12/7，The Fields at Siam Country Club, Pattaya）和 FAQPage（3 问），FAQ 内容和页面上可见的 FAQ 一致。
  - 页脚新增 `#about`：“关于本站”（标题 + 3 段说明用途：时间表、离线地图、离线用法、数据来源）和 3 条 FAQ。静态 HTML 是英文，供不跑 JS 的爬虫读取；app.js 按界面语言用 i18n 键 `aboutTitle` / `about` / `faq` 重新渲染。
  - 新增 `site/robots.txt` 和 `site/sitemap.xml`，域名写死为 wonderfruit-offline-map.pages.dev。
  - manifest 的 name / description 加入关键词。
  - 页脚底部留白加到 5.5rem，避免最后一条 FAQ 被浮动的标签栏挡住。
- 文件：
  - `site/index.html`、`site/app.js`（docTitle、#about 渲染）、`site/style.css`（`.about`、`.foot` 底部留白）。
  - `site/i18n/en.json` 和 `site/i18n/zh.json`（docTitle、aboutTitle、about、faq；en 的 title 改了）。
  - `site/manifest.webmanifest`、`site/robots.txt`、`site/sitemap.xml`、`site/sw.js` 升到 v16。
  - `tests/offline-test.mjs`：切到英文的断言改为匹配 “Timetable”。
  - README。
- 验证：
  - 本地 offline-test 18/18，map-test 25/25。
  - JSON-LD 能被 JSON.parse 解析。
  - en-US 和 zh-CN 两种浏览器语言下，标题、h1、关于区块语言都正确，页面上没有 github 链接，没有 JS 报错。
  - 中文页脚截图正常。
  - 未验证：Google Rich Results Test / Search Console（需要用户自己提交 sitemap）。
- 下一步：
  - 用户在 Google Search Console 验证站点并提交 sitemap.xml；百度可以另外提交。
  - 可选：做一张 1200×630 的分享图；绑定自定义域名后同步改 canonical、og:url、robots 和 sitemap。

## 2026-11-30 · 第 17 轮：正式域名 wondermap.live

- 决定：正式域名定为 https://wondermap.live/ （已绑定到 Cloudflare Pages，访问返回 200）。canonical、og:url、og:image、JSON-LD 的 url / @id、robots.txt 的 Sitemap 行、sitemap.xml 全部改成新域名。pages.dev 地址仍然能访问，靠 canonical 指向新域名来合并收录。
- 文件：`site/index.html`、`site/robots.txt`、`site/sitemap.xml`、`site/sw.js`（v17）、README（SEO 说明、线上测试命令、安装步骤里的网址）。
- 验证：见本轮提交后的线上检查（新域名上的 sw v17、robots / sitemap、离线测试）。还没在 Search Console 提交，未验证。
- 下一步：用户在 Google Search Console 添加 wondermap.live 并提交 sitemap。可选：在 Cloudflare 用 Bulk Redirects 把 pages.dev 301 跳转到 wondermap.live。

## 2026-12-03 · 第 18 轮：变色龙 logo、favicon 和分享图

- 决定：
  - 新 logo 是一只变色龙趴在树枝上：卷尾，身体从珊瑚橙经金黄渐变到奶油色（表示“变色”），有条纹，大眼睛，底色是主色鼠尾草绿。图形缩放 0.92 放在中间，落在 maskable 图标的安全区内；16px 下仍然认得出。
  - 分享图 `site/og.png`（1200×630，约 96 KB）：左边是圆角 logo，右边是 “Timetable & Offline Map”、副标题、中文一行和 wondermap.live。
  - 图片用 Playwright 渲染（开发脚本，用 PW_DIR 指向安装位置，不进项目依赖），替换掉旧的纯 Node 画图脚本 make-icons.mjs，因为那个脚本画不了复杂图形。
  - 新增 `site/favicon.ico`（内含 32 和 48 px 的 PNG），给只请求 /favicon.ico 的浏览器和搜索引擎用。
  - og:image 换成 og.png，并补上宽、高和 alt；Twitter 卡片改为 summary_large_image。og.png 不放进 SW 缓存，因为它只给分享平台抓取用。
- 文件：`site/icons/icon.svg`、`icon-180.png`、`icon-192.png`、`icon-512.png`、`site/favicon.ico`、`site/og.png`、`site/index.html`、`site/sw.js`（v18）；新增 `scripts/render-images.mjs`，删除 `scripts/make-icons.mjs`；README。
- 验证：
  - 本地 offline-test 18/18，map-test 25/25。
  - 看过页头 logo 截图、32/16px 预览和 og.png 截图。
  - 线上的检查结果见提交后的检查。
  - 微信、X、Facebook 实际分享时的卡片效果未验证；Facebook 可以用 Sharing Debugger 刷新缓存。
- 下一步：可选，等用户确认 logo 风格后再微调。

## 2026-12-04 · 第 19 轮：导入 / 同步官方分享的日程

- 决定：
  - 官方分享链接 `wonderfruit.co/schedule?id=<uuid>` 的页面由前端调用公开接口 `https://4aduywkbm1.execute-api.ap-southeast-1.amazonaws.com/prod/schedule?uid=ap-southeast-1:<uuid>`，返回 `{firstname, schedules:[官方场次 _uid]}`，带 `access-control-allow-origin: *`，所以静态站可以直接在浏览器里调用，不需要后端。
  - 场次 `_uid` 在 /directory 数据的 `content.schedules[]._uid` 里。抓取脚本现在把它写进 `sessions[].u`；去重合并时多个 uid 用逗号拼接。schedule.json 增加约 60 KB。
  - 页脚最上方加了“导入官方分享的日程”框：
    - 输入框接受链接或整段分享文字，优先取 `?id=` 后面的 UUID，否则取文中第一个 UUID。
    - 显示“{名字} 的日程 · N 场”，按节日日分组列出，每行可以单独加星。
    - 本站暂时没有的场次只显示数量提示。
  - “全部加入收藏并保持同步”会把 `{id, name, keys: 官方uid→收藏键, at}` 存进 `wf.officialSync`。之后每次联网打开都静默同步一次，也可以点“立即同步”或“取消同步”：
    - 官方新增的场次 → 自动收藏；
    - 官方移除的场次 → 取消收藏；
    - 用户手动取消过的不会再加回来；
    - 时间改了 → 收藏键跟着迁移；
    - 读取失败 → 不改动收藏。
  - 只关联一个分享，即用户自己的；看朋友的分享时可以只逐个加星、不关联。
  - 打开 `wondermap.live/?id=<uuid>` 会直接导入（和官方链接用同一个参数，换掉域名就能用）。
  - 分享者的名字只在本机显示和保存，不发送到别处。
- 文件：`scripts/fetch-schedule.mjs`（`u` 字段）、`site/data/schedule.json`（已重新抓取）、`site/app.js`（导入 / 同步）、`site/index.html`（`#import`）、`site/style.css`、两个 i18n 文件、`site/sw.js`（v19）；新增 `tests/import-test.mjs`；README。
- 验证：
  - import-test 18/18：用 page.route 模拟官方接口，测了整段文字解析、匹配、未知 id 提示、全部收藏、同步增删、手动取消被保留、同步失败不改收藏、取消同步、?id= 链接、英文界面。
  - offline-test 18/18，map-test 25/25。
  - 用户给的真实分享链接：在本地页面的真实浏览器里通过官方接口读到 23 场，全部匹配（CORS 正常）。
  - 线上验证见提交后的检查。真机未验证。
- 下一步：
  - 官方接口没有文档，结构变化时导入会显示“读取失败”，不会影响其他功能；如果出问题，去看官网 `_astro/ScheduleComponent.*.js` 找新的接口地址。
  - 可选：支持同时关联多个朋友的分享，并在时间轴上标出朋友的选择。

## 2026-12-04 · 第 20 轮：区域底色、高清原图（仅本地预览）、“我的位置”直线指引

- 决定：
  - **官方高清原图不随站发布**。官网条款没有给出可再分发的授权，所以原图瓦片只生成到本地 `site/data/hd/`（已写入 .gitignore）。线上继续用简化重绘，页面保留来源说明。拿到 Wonderfruit 书面许可之后，去掉 .gitignore 那一行、提升 VERSION 就能发布（sw.js 和 map.js 已支持，没有 data/hd 时自动跳过）。
  - **高清原图复用现有配准**：build-basemap.mjs 把仿射 + 高斯局部校正的参数导出到 `scripts/sitemap/fit.json`。`warp-raster.py` 用同一套参数做反向映射（不动点迭代，往返误差约 1e-5 m），把 12272×8670 原图重采样成 0.125/0.25/0.5 m/px 三级 512 px WebP 瓦片，再加一张 2048 px 总览图，共 7.6 MB。没有拉伸，也没有重新手标点。前端按设备像素选级别，只加载视野内的瓦片。原图模式下隐藏覆盖标签（选中的舞台和下一站除外），避免和原图文字重叠。
  - **只画直线，不画步行路线**：OSM（API 0.6 bbox 查询）里场地内只有 17 条零散 way（track/path/农场路），不是节日步道，也无法证明连通；Overpass 镜像都失败了；trace.json 的步道是手画示意。没有可信、连通的路网，所以只显示直线距离、八方位 + 度数和一条虚线，并在文字里写明“直线指引，不是步行路线”。
  - 按用户追加的要求，把官方地图的 8 个主要区域画成半透明底色多边形，并在总览时用大写字母标注区域名。总览时同名舞台的小标签让位，避免重复。
  - 定位用 watchPosition（高精度），首次在场内定位后自动居中。出现以下情况都不影响查图和看日程：拒绝授权（停止并提示）、信号弱或超时（保留上一次位置并继续重试）、不在场地 ±400 m 内（只提示距离，不画点）、精度 >100 m（标黄提示）。从日程点舞台名跳到地图时，如果定位开着，视图会同时框住“我”和舞台。位置只在本机使用，不上传。
  - 下载提示从“约 2.5 MB”改为“约 3 MB”（实测 2.9 MB）。
- 文件：
  - `scripts/sitemap/trace.json`：districts + Bath House 标注。
  - `scripts/build-basemap.mjs`：输出 dist 要素和 fit.json。
  - 新增 `scripts/sitemap/fit.json`、`check-fit.mjs`、`warp-raster.py`（开发用）。
  - `site/data/basemap.json`（35 KB）。
  - `site/map.js`：区域、hdLayer/updateTiles、定位模块、centreOn 框住两者。
  - `site/style.css`、两个 i18n 文件、`site/sw.js`（v20，可选 wf-hd 缓存）、`index.html`（3 MB 文案）。
  - `.gitignore`、README。
  - `tests/map-test.mjs`：第 6 节。
  - `tests/offline-test.mjs`：本地有 hd 时加测断网缩放瓦片。
- 验证：
  - 配准，用未参与校准的地标核对（check-fit.mjs）：
    - 独立点位 Oracle Den 10.0 m、Indigo World 14.3 m、Laan Sap Pa Rod 2.1 m、Boutique Bar 12.3 m，中位 12 m，最大 14 m。
    - 留一法（35 个控制点）中位 10.8 m，最大 39 m（Hive of Wonder）。
    - 面状场地（Ancestral Forest、The Entrance、Wonderness）偏差 45–60 m，原因是官方坐标是区域内一点而不是图标位置，只作参考。
    - 在高清原图叠加截图上目视确认点位落在官方图标上。
  - **模拟定位测试**（Playwright 的 setGeolocation / 桩函数，不是真实 GPS），map-test 45/45：
    - 蓝点、精度圈和 ±米数；
    - 到 Forest Stage 的直线距离与独立计算的 289 m、90° 一致；
    - 走动更新 290 → 120 m；
    - 精度差会提示；
    - 在曼谷时提示“不在现场（约 109 公里）”；
    - 停止定位；
    - 拒绝授权后舞台面板和时间轴照常可用；
    - POSITION_UNAVAILABLE / TIMEOUT 显示“暂时无法定位，仍在重试”；
    - 视图同时框住我和舞台；
    - 8 个区域有标注；
    - 生产环境（无 data/hd）不出现原图层；
    - 本地原图：放大后加载 0 级瓦片，覆盖标签隐藏，可以切回简化图。
  - **离线流程**：
    - 生产情况（移走 data/hd）offline-test 18/18，下载 2.9 MB：断网重开、地图、点从未打开过的舞台都通过。
    - 本地有原图时 19/19，下载 10.2 MB，断网后放大 9 块瓦片都从缓存读出。
  - import-test 18/18。
  - 深色模式和英文界面截图目视正常。
  - **现场实测未验证**：真实 GPS 在场内的精度、iOS/Android 的权限弹窗、走动时的耗电，都要到 12 月节日现场才能测。真机未验证。
- 下一步：
  - 节日现场用真机实测定位：误差、方向是否正确、iOS 独立 PWA 里的权限行为。
  - 如果拿到官方地图再分发许可，就发布 data/hd（约 7.6 MB，可以考虑做成“下载高清地图”的可选项）。
  - 如果官方公开场内步道数据，或现场核实了步道，再考虑画步行路线。
- 上线核对（提交 691463a 之后）：线上 sw.js 已是 v20。`/data/hd/index.json` 被 Pages 回退成 HTML，前端和 SW 按 content-type 判断后忽略，不显示原图层。线上 offline-test 18/18，下载 2.9 MB。

## 2026-12-06 · 第 21 轮：定位朝向箭头、筛选栏吸顶

- 决定：
  - **朝向来源**：优先用罗盘。iOS 用 `webkitCompassHeading`，在点“我的位置”时调用 `DeviceOrientationEvent.requestPermission()`，这样权限弹窗由用户点按触发。Chrome/Android 用 `deviceorientationabsolute`，heading = 360 − alpha，并加上屏幕旋转角。没有罗盘时，用 GPS 行进方向（`coords.heading`，速度 ≥ 0.7 m/s）。罗盘 3 秒内有读数时优先用罗盘；停下来后 GPS 方向就隐藏。
  - 新版 Chromium 也有 `requestPermission()`，但会返回 `'prompt'`，所以不再按返回值决定是否监听：总是挂监听，没有权限时事件本来就不会触发。
  - 蓝点上画一个半透明光束和三角箭头，随朝向旋转。地图是正北朝上，旋转角就是方位角。
  - 选中舞台后多一行相对方位，例如“按手机朝向：舞台在你右前方（罗盘仅供参考…）”，或“按你行走的方向：…”，分 8 个方位。只有相对方位所在的格变化时才重画文字，旋转本身每帧最多更新一次。
  - **筛选栏吸顶**：`.filters`（搜索、类别、两个勾选项）用 `position: sticky`，`top` 取 `--hdr`。`--hdr` 由 ResizeObserver 跟随标题栏高度变化（字体、语言、slim 状态都会改变高度）。真正吸住后加 `.stuck`，显示半透明模糊背景和阴影。吸住前后高度不变：分隔线用 box-shadow，不用 border，避免内容跳动。
- 文件：`site/map.js`（hdg 模块、medot 里的 `.hdg`、locbar 相对方位）、`site/app.js`（stickyFilters）、`site/style.css`、两个 i18n 文件（locRelC、locRelG、rels）、`site/sw.js`（v21）、`tests/map-test.mjs`（朝向和吸顶测试）、README。
- 验证：
  - map-test 51/51，**模拟**项：
    - 合成 deviceorientationabsolute 事件：朝东时箭头 rotate(90)，舞台“正前方”；转向北后变“右侧”。
    - 桩 GPS 向南走（heading 180，速度 1.2）：箭头朝南，“按你行走的方向：舞台在你左侧”。
    - 日程页滚动 1500px 后，筛选栏贴在标题栏下沿（间隙 0），搜索框仍可输入。
  - offline-test 19/19（本地有 hd），import-test 18/18。
  - 吸顶栏在浅色和深色下截图目视正常。
  - **真机未验证**：iOS 的“运动与方向”权限弹窗、真实罗盘的方向和偏差（包括横屏）、Android 的 absolute 事件，都要用真机或到现场测。
- 下一步：
  - 现场或真机核对罗盘方向（可以对着已知方向的舞台验证）。
  - 如果吸顶栏在小屏手机上占的高度太多，可以考虑吸住时把两个勾选项收进一个“筛选”按钮。
- 上线核对：线上 sw.js 已是 v21，线上 offline-test 18/18。
