# CLAUDE.md

Wonderfruit 2026 离线日程指南：轻量、开源、以手机为主的 PWA，部署在 Cloudflare Pages。

## 每次新会话必须先做

1. 读本文件 `CLAUDE.md`。
2. 读进度日志 `docs/PROGRESS.md`（重点看最后一条记录的“下一步”）。
3. 运行 `git status` 和 `git log --oneline -10`，确认工作区状态与日志一致。

## 每轮结束前必须做

在给出最终回复之前，向 `docs/PROGRESS.md` **末尾追加**一条记录（不要改写旧记录），包含：

- 日期
- 重要决定（以及原因）
- 修改了哪些文件 / 功能
- 验证结果：实际测过什么、结果如何；没测过的明确写“未验证”
- 下一步

只记后续接手需要的信息，不写过程流水账。

## 项目约定

- 不引入构建步骤和前端框架：静态 HTML/CSS/JS，`site/` 目录由 Cloudflare Pages 连接 GitHub 仓库自动发布（推送 `main` 即上线）。
- 抓取脚本用 Node（无第三方依赖，Node ≥ 20），位于 `scripts/`。
- 数据：`site/data/schedule.json`（排期 + 艺人简介 + 来源/更新时间）。抓取失败时不得覆盖上次有效数据。中文简介 `site/data/bios-zh.json`（`scripts/translate-bios.mjs`，按英文哈希判断过期），头像 `site/avatars/`（`scripts/fetch-avatars.mjs`）。
- 地图：`site/map.js`（app.js 之后加载）。舞台以 `venueId` 关联日程与地图；坐标来自官网（`geo:"official"`），缺失时才用 `scripts/venue-geo-manual.json`（`geo:"manual"`），未实地核实的位置不要猜。底图 `site/data/basemap.json` 由 `scripts/build-basemap.mjs` 从 `scripts/sitemap/trace.json`（官方节日地图的简化重绘 + 舞台控制点）配准生成，页面保留来源说明，不缓存地图瓦片。简介跟随界面语言（中文界面：中文 + 折叠英文原文；英文界面：只英文）。
- 测试：`tests/offline-test.mjs`（离线全流程）和 `tests/map-test.mjs`（地图、假时钟）；Playwright 不进项目依赖，用 `PW_DIR` 指向。
- 视觉：主色 Sage Green（变量在 `style.css` 顶部），字体 Jost（自托管在 `site/fonts/`）。不用 `viewport-fit=cover`，避免被刘海/灵动岛遮挡。
- 时间一律以泰国当地时间（Asia/Bangkok, UTC+7）的 ISO 字符串保存，带 `+07:00` 偏移；跨午夜演出按“节日日”（festival day，以早上 6:00 为分界）归组。
- 语言包：`site/i18n/zh.json`、`site/i18n/en.json`。
- 改动缓存资源后，提升 `site/sw.js` 里的 `VERSION`。
