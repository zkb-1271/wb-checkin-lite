# 签到（wb-checkin-lite）

WB-Checkin 的重做版：只保留「账号签到」这一页的功能，界面按 `~/kb/ui-app` 的规范重画。
本地 Node 服务 + Swift 原生外壳，488 KB。

![界面](docs/screenshot.png)

## 它做什么

- 多账号每日签到（独立凭证，各自授权，互不影响）
- 积分余额与包明细（只读，不消耗积分）
- 积分消耗趋势（7 / 14 / 30 天 / 全部历史，本地累计并兼容老缓存；Chart.js 4.6.1，vendor 在 `web/vendor/`，不联网）
- 待体验任务清单（含一键领已完成任务的奖励）
- 自动签到：启动即签 + 每日兜底时刻（默认 12:00 / 18:00 / 20:00 三次，可改）
- 菜单栏常驻：关窗收进托盘，点 ✓ 回主窗口，托盘里可直接「立即签到全部」
- 签到日志（最近 500 条）

**砍掉的**：本地 AI 监控、模型摆渡、国际版摆渡、菜单栏硬盘/网速/CPU 内存监控、
界面自动化（辅助功能授权）、新建会话用免费模型。

## 装法

```bash
cd shell && bash build.sh
cp -R dist/签到.app /Applications/
```

首次打开若提示「无法验证开发者」：右键 → 打开。

## 数据在哪

数据在 `~/.wb-checkin/`（原 WB-Checkin 的数据目录，旧 App 已于 2026-11-06 删除，
本工具是唯一使用者）：

| 文件 | 用途 |
| --- | --- |
| `accounts.json` | 账号与凭证（0600） |
| `config.json` | 自动签到开关、兜底时刻、成长中心开关 |
| `checkin-logs.json` | 签到日志 |

两个程序可以同时存在；同时写账号库时有文件锁（`.lite.lock`）串行化。
**注意**：refresh token 是轮换制，两个程序别同时刷同一个号，否则后到者会拿到 `12153`。

## 结构

```
server/index.mjs      HTTP 服务：路由、静态文件、定时签到
server/lib/api.mjs    官方接口封装、token 续期（单飞）、签到
server/lib/credits.mjs积分余额与用量
server/lib/growth.mjs 成长中心：任务/旅行/盲盒
server/lib/oauth.mjs  添加账号（auth/state → 浏览器 → 轮询）
server/lib/store.mjs  账号库读写（原子写、0600、文件锁）
web/                  前端（原生 JS，无构建）
shell/main.swift      WKWebView 外壳，拉起并托管 Node 子进程
shell/make_icon.swift 生成黑白打勾图标
```

## 安全边界

- 服务只 `listen 127.0.0.1:4290`
- 每次启动生成随机 token，写进首页 `<meta>`；所有 `/api` 请求必须带 `X-WB-Token`，
  防止任意网页跨站打本地端口
- 前端拿不到任何 token 字段（`store.view()` 里刻意不含）
- 不碰充值、订阅、额度接口

交接与踩坑见 `.internal/AGENTS.md`。
