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
