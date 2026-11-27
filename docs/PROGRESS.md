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
