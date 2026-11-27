# Wonderfruit 2026 离线日程 · Offline Guide

非官方、开源、轻量的 Wonderfruit 2026（12 月 3–7 日，泰国芭提雅）离线日程。手机优先，可作为 PWA 添加到桌面，下载一次后断网也能用。

An unofficial, open-source, offline-first schedule for Wonderfruit 2026. Chinese / English UI.

- 按日期、舞台/场地、类别查看排期，支持搜索和收藏（收藏存在本机）
- 所有时间为泰国当地时间（UTC+7），与手机所在时区无关
- 跨午夜演出：凌晨 6 点前开始的场次归入前一晚，并标注“次日 / 凌晨”
- 艺人/活动简介（官方英文原文）、中英文界面切换
- “下载离线指南”：缓存页面、完整排期、全部简介和两种语言包（约 0.8 MB）。艺人图片仅在联网查看过后才离线可用

数据来自官方网站 [wonderfruit.co/directory](https://www.wonderfruit.co/directory)。排期以官方为准；内容版权归 Wonderfruit 所有，代码采用 MIT 许可。

## 在手机上安装

1. 用手机浏览器打开本站公开网址。
2. **iPhone（Safari）**：点分享按钮 → “添加到主屏幕”。**Android（Chrome）**：菜单 → “安装应用 / 添加到主屏幕”。
3. **从桌面图标打开一次（联网）**，点“下载离线指南”，看到“✓ 已可离线使用”即可。
   iPhone 上桌面应用与 Safari 的缓存是分开的，所以这一步要在桌面图标里做。

## 更新排期

```bash
node scripts/fetch-schedule.mjs   # Node ≥ 20，无依赖
```

写入 `site/data/schedule.json`，其中 `meta` 记录来源网址、抓取时间 `fetchedAt` 和官方内容最后修改时间 `sourceUpdatedAt`。抓取或校验失败（页面结构变化、数据量骤减超过一半等）时不覆盖旧文件，并以非零状态退出。已打开过的手机会在下次联网时自动拿到新数据。

## 部署（Cloudflare Pages，跟随 Git 自动发布）

站点托管在 Cloudflare Pages，连接本 GitHub 仓库：推送到 `main` 即自动发布。

- 构建命令：留空（无构建步骤）
- 输出目录：`site`
- 生产分支：`main`

`.github/workflows/update-schedule.yml` 每 6 小时（或在 Actions 里手动运行）抓取一次排期，内容有变化才提交，Cloudflare 随即重新发布。

自己 fork 部署：Cloudflare 控制台 → Workers & Pages → 创建 → Pages → 连接 Git，选仓库并按上面三项填写。站点只用相对路径，也可直接放到 GitHub Pages 或任何静态托管。

本地预览：`python3 -m http.server -d site 8000`，打开 http://localhost:8000 。

## 测试

离线验收测试用真实浏览器跑完“联网下载 → 关闭 → 停服务器并断网 → 重新打开”的流程。Playwright 不是项目依赖，装在任意目录即可：

```bash
mkdir -p /tmp/pw && (cd /tmp/pw && npm i playwright)
PW_DIR=/tmp/pw node tests/offline-test.mjs
```

## 结构

```
scripts/fetch-schedule.mjs   抓取官方排期 → site/data/schedule.json
scripts/make-icons.mjs       生成 PNG 图标
site/                        静态站点（index.html、app.js、style.css、sw.js、i18n/、data/）
tests/offline-test.mjs       离线端到端测试
docs/PROGRESS.md             开发日志
```

## 用 Claude 继续开发

在仓库根目录新开会话，直接复制：

```
claude "先读 CLAUDE.md 和 docs/PROGRESS.md，运行 git status 确认状态，然后从日志最后一条的“下一步”继续。"
```
