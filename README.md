# Wonderfruit 2026 离线日程 · Offline Guide

非官方、开源、轻量的 Wonderfruit 2026（12 月 3–7 日，泰国芭提雅）离线日程。手机优先，可作为 PWA 添加到桌面，下载一次后断网也能用。

An unofficial, open-source, offline-first schedule for Wonderfruit 2026. Chinese / English UI.

- 纵向时间轴：按日期、舞台查看；同时开始/重叠的活动排在时间轴左右两侧，带艺人小头像；选单个舞台时为紧凑列表（左侧起止时间，时间重叠的活动归为一组并标注“N 项时间重叠”，显示“现在”位置）
- 时间轴上方可切换“时间轴 / 总表”：总表横轴是舞台、纵轴是时间，一屏看当天所有舞台的全部活动（在一屏高的限宽框内滑动，舞台名和时间刻度固定；时间块上也能直接点星收藏；音乐舞台排在前面；时间重叠的活动在同一舞台列里分栏；点舞台名进入该舞台的时间轴，点活动看详情；时间刻度到次日凌晨 5:00 为止，有 5–6 点开始的日出场时到 6:00）
- 搜索框、类别和“含开放时间 / 只看收藏”组成的筛选栏在滚动时吸附在顶部标题栏下方，随时可用
- 支持类别筛选、搜索和收藏（按场次收藏：同一活动多次开放时只收藏点了星的那一场，详情页每个场次都有星标；收藏存在本机）
- 所有时间为泰国当地时间（UTC+7），与手机所在时区无关
- 跨午夜演出：凌晨 6 点前开始的场次归入前一晚，并标注“次日 / 凌晨”
- 艺人/活动简介跟随界面语言：中文界面显示中文译文（非官方翻译），英文原文折叠在“查看英文原文”里；英文界面只显示英文
- “下载离线指南”：缓存页面、完整排期、中英简介、头像、字体和语言包（约 3 MB）。大图仅在联网查看过后才离线可用
- 地图页（底部“地图”标签）：舞台位置取自官网地图数据；底图参照[官方节日地图](https://wonderfruit.co/2026/map)简化重绘（草地、树林、湖、道路、主要步道、露营区、出入口、厕所、医疗点、饮水点、ATM 和信息帐篷，离线可用；地图下方有图例）。官方地图上的主要区域（Living Village、Enfold、The Quarry、Solar Village、Molam World、Farm Village、Wonderness、Ancestral Forest）用不同底色和大字标出，缩小时一眼看出各区位置。主舞台常显名称，小型装置/酒吧为小圆点，放大后显示更多
  - 日程里点舞台名 → 地图居中并高亮该舞台；地图上点舞台 → 当前艺人、剩余时间、下一场和简介，可跳回该舞台日程
  - “现在 / 30 分钟后 / 选时间”切换，按曼谷时间显示各舞台状态，处理跨午夜、舞台空档和结束时间未公布
  - “我的位置”（地图右侧定位按钮）：授权后显示蓝点和精度圈，走动时更新；选中舞台后显示**直线**距离和方位（如“直线 290 m，方向 东（90°）”），并画一条虚线。蓝点上的箭头和光束表示你的朝向（优先用手机罗盘，iPhone 首次会请求“运动与方向”权限；没有罗盘时用走路的 GPS 行进方向），并提示舞台在你“正前方 / 右前方 / 左侧…”。这只是直线指引，不是步行路线：OpenStreetMap 里场地内只有零散的农场小路，官方也没有公开场内步道数据，无法核实哪条路真能走，所以不画路线。拒绝授权、信号弱、不在现场时给出提示，地图和日程照常可用；位置只在本机使用，不上传
  - “只看我的下一站”：高亮还赶得上的收藏场次及所在舞台（按顺序编号连线）；收藏撞场显示实际重叠分钟，可并排对比两位艺人的简介
- 页面底部“导入官方分享的日程”：粘贴 wonderfruit.co 的 My Schedule 分享链接（`wonderfruit.co/schedule?id=…`，或整段分享文字），按官方场次 ID 匹配到本站场次，可一键全部收藏并“保持同步”（之后每次联网打开都会重新读取：官方新增的场次自动收藏、移除的取消收藏，手动取消过的不会再加回来，时间改了会跟着改）。也可以直接打开 `https://wondermap.live/?id=<分享 ID>`。读取分享需要联网（官网公开接口，允许跨域），匹配和收藏在本机完成
- 页面底部“保存到手机桌面”按钮（Android 直接弹出安装，iPhone 显示操作步骤）

SEO：`index.html` 里有标题/描述/关键词（Wonderfruit timetable、schedule、set times、lineup、offline map 等）、canonical、Open Graph、JSON-LD（WebSite + WebApplication + FAQPage），页脚有可被抓取的“关于本站 + 常见问题”（随界面语言切换，静态 HTML 为英文）；`site/robots.txt` 和 `site/sitemap.xml` 指向 https://wondermap.live/ （正式域名，再换域名时要一起改）。

网站用 Google Tag Manager（GTM-53VLJSLD）加载 GA4（G-FGF01HX8ZP）统计访问量；本地预览和自动化测试中不加载，断网时也不影响使用。

数据来自官方网站 [wonderfruit.co/directory](https://www.wonderfruit.co/directory)。排期以官方为准；内容版权归 Wonderfruit 所有，代码采用 MIT 许可。

## 在手机上安装

1. 用手机浏览器打开 https://wondermap.live/ 。
2. **iPhone（Safari）**：点分享按钮 → “添加到主屏幕”。**Android（Chrome）**：菜单 → “安装应用 / 添加到主屏幕”。
3. **从桌面图标打开一次（联网）**，点“下载离线指南”，看到“✓ 已可离线使用”即可。
   iPhone 上桌面应用与 Safari 的缓存是分开的，所以这一步要在桌面图标里做。

## 更新排期

```bash
node scripts/fetch-schedule.mjs          # 抓取排期（Node ≥ 20，无依赖）
node scripts/fetch-avatars.mjs           # 下载新增/变化条目的 96px 头像到 site/avatars/
node scripts/translate-bios.mjs status   # 查看还缺多少中文简介
ANTHROPIC_API_KEY=… node scripts/translate-bios.mjs api   # 用 Claude API 翻译缺失/过期的简介
```

中文简介存在 `site/data/bios-zh.json`，按英文原文的哈希记录；官方改了简介就会被判为过期、重新翻译。没有翻译的条目只显示英文。也可以 `export` 导出待译文件、手动/用其他工具翻译后 `merge` 合并。在 GitHub 仓库 Secrets 里加 `ANTHROPIC_API_KEY`，定时任务就会自动翻译新简介。

舞台坐标随排期一起抓取（官网地图的中心点/多边形，存于 `venues[*].lat/lon/poly`，`geo: "official"`）。官网缺坐标的舞台可在 `scripts/venue-geo-manual.json` 里手动补（`{"<venueId>": {"lat":…, "lon":…}}`，仅在官方缺失时生效，标记为 `manual`），未核实前请勿填写猜测值。

底图很少需要更新。`scripts/sitemap/trace.json` 是官方节日地图（https://wonderfruit.co/2026/map ）的简化重绘：陆地/湖/树林/道路停车场的轮廓由 `scripts/sitemap/trace.py`（开发用，需 Python + OpenCV，不是项目依赖）从官方大图自动描出，厕所/医疗点/饮水点/ATM/信息帐篷由 `scripts/sitemap/icons.py` 在官方大图上模板匹配找出，`--snap` 会把手画步道吸附到图上浅色小路；露营区、出入口标注和舞台控制点为手工标注（坐标是官方地图缩放到 1600 px 宽时的像素）。`node scripts/build-basemap.mjs` 用控制点（舞台名 → 官方地图像素）对照官网舞台经纬度做仿射配准，再加平滑的局部校正让舞台落在官方地图上对应的位置，输出 `site/data/basemap.json`（约 35 KB；失败保留旧文件），同时把配准参数写入 `scripts/sitemap/fit.json`。`trace.json` 的 `districts` 是官方地图上各区域的轮廓（1600 px 坐标、色调、标注点）。

`node scripts/sitemap/check-fit.mjs` 用未参与配准的地标（官方坐标为点位的小型场地）核对配准误差，并做控制点留一法检验（当前：独立点位中位 12 m、最大 14 m；留一法中位 11 m）。

**官方高清原图（仅本地预览，不发布）**：`python scripts/sitemap/warp-raster.py <官方地图原图.jpg>`（开发用，需 numpy + OpenCV）按 `fit.json` 的同一套配准把官方原图重采样成 0.125/0.25/0.5 m/像素三级 WebP 瓦片，写到 `site/data/hd/`（约 7.6 MB）。本地存在该目录时，地图自动改用原图（舞台/设施点位和日程联动不变，原图已有文字时隐藏覆盖标签；右下角可切回简化图），“下载离线指南”也会把瓦片一起缓存。官方地图未找到允许再分发的授权，所以 `site/data/hd/` 已写入 `.gitignore`，线上只用简化重绘；拿到授权后再考虑发布。地图内容版权归 Wonderfruit，页面右下角注明来源；不缓存任何地图瓦片。

写入 `site/data/schedule.json`，其中 `meta` 记录来源网址、抓取时间 `fetchedAt` 和官方内容最后修改时间 `sourceUpdatedAt`。抓取或校验失败（页面结构变化、数据量骤减超过一半等）时不覆盖旧文件，并以非零状态退出。已打开过的手机会在下次联网时自动拿到新数据。

## 部署（Cloudflare Pages，跟随 Git 自动发布）

站点托管在 Cloudflare Pages，连接本 GitHub 仓库：推送到 `main` 即自动发布。

- 构建命令：留空（无构建步骤）
- 输出目录：`site`
- 生产分支：`main`

`.github/workflows/update-schedule.yml` 每 6 小时（或在 Actions 里手动运行）抓取排期、补头像（有密钥时再翻译新简介），内容有变化才提交，Cloudflare 随即重新发布。

自己 fork 部署：Cloudflare 控制台 → Workers & Pages → 创建 → Pages → 连接 Git，选仓库并按上面三项填写。站点只用相对路径，也可直接放到 GitHub Pages 或任何静态托管。

本地预览：`python3 -m http.server -d site 8000`，打开 http://localhost:8000 。

## 测试

离线验收测试用真实浏览器跑完“联网下载 → 关闭 → 停服务器并断网 → 重新打开”的流程。Playwright 不是项目依赖，装在任意目录即可：

```bash
mkdir -p /tmp/pw && (cd /tmp/pw && npm i playwright)
PW_DIR=/tmp/pw node tests/offline-test.mjs   # 含断网后打开地图、点从未打开过的舞台
PW_DIR=/tmp/pw node tests/map-test.mjs       # 地图⇄日程互跳、跨午夜、空档、未公布结束时间、收藏撞场（假时钟）、区域底色、模拟定位（直线距离/方向、走动更新、拒绝授权、无信号、不在现场）
PW_DIR=/tmp/pw node tests/import-test.mjs    # 导入官方分享日程（模拟官方接口）：匹配、全部收藏、同步增删、?id= 链接
SITE_URL=https://wondermap.live/ PW_DIR=/tmp/pw node tests/offline-test.mjs   # 测线上
```

## 结构

```
scripts/fetch-schedule.mjs   抓取官方排期 → site/data/schedule.json
scripts/fetch-avatars.mjs    头像缩略图 → site/avatars/
scripts/translate-bios.mjs   中文简介 → site/data/bios-zh.json
scripts/build-basemap.mjs    官方地图重绘配准 → site/data/basemap.json
scripts/sitemap/             trace.json（重绘数据+区域+控制点）、fit.json（配准参数）、check-fit.mjs（独立地标核对）、trace.py / icons.py / warp-raster.py（开发用：描图、找图标、步道吸附、高清原图本地预览瓦片）
scripts/venue-geo-manual.json 手动补的舞台坐标（仅官方缺失时）
scripts/render-images.mjs    由 icons/icon.svg（变色龙 logo）渲染 PNG 图标、favicon.ico 和 1200×630 分享图 og.png（开发用，需 PW_DIR）
site/                        静态站点（index.html、app.js、map.js（地图/现在/下一站/撞场对比）、style.css、sw.js、i18n/、data/、avatars/、fonts/ 内置 Jost 字体，OFL 许可）
tests/offline-test.mjs       离线端到端测试
tests/map-test.mjs           地图功能端到端测试
tests/import-test.mjs        导入官方分享日程测试
docs/PROGRESS.md             开发日志
```

## 用 Claude 继续开发

在仓库根目录新开会话，直接复制：

```
claude "先读 CLAUDE.md 和 docs/PROGRESS.md，运行 git status 确认状态，然后从日志最后一条的“下一步”继续。"
```
