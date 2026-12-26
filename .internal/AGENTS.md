# AGENTS.md · 签到（wb-checkin-lite）

最后更新：2026-11-05

## 这是什么

WB-Checkin（第三方签到 App）的重做版。原版是 Tauri + React，功能塞了七八个模块；
这个版本只留「账号签到」一页，界面按 `~/kb/ui-app` 重画。技术栈换了：
**Node 本地服务 + 原生 JS 前端 + Swift WKWebView 外壳**，本机没有 Rust 工具链也能维护。

## 环境事实

- **分享版（2026-11-22 起）**：服务端用 `bun build --compile` 编译成独立二进制
  （`Resources/checkin-server-arm64`，arm64，~89MB），外壳优先 spawn 它，
  node 只是开发回退。朋友机器零依赖。
- 坑：编译后 `import.meta.url` 是 Bun 虚拟路径，**web 目录要从
  `process.execPath` 旁找**（`Resources/app/web`），按 `__dirname` 找必 404。
- 编译用 bun ≥1.4（`~/.bun/bin/bun`），两条 target 命令在 build.sh 里。
- 外壳本身只编了 arm64，Intel Mac 跑不了（要支持得做 universal binary）。

- 旧 WB-Checkin（Tauri 版）已于 2026-11-06 验证通过后删除（App + 源码仓库 + 备份）；
  其逆向接口的成文记录保留在 `.internal/接口笔记.md`。
- 本机没有别的程序再写 `~/.wb-checkin/`，文件锁仍保留（防御性）。

- 数据目录 `~/.wb-checkin`，与原版**共用**，账号不用重新登录
- 服务端口 `127.0.0.1:4290`（原版模型的 41980 / 8799 不冲突）
- 构建只需 Swift 6 + Node 22，无 npm 依赖
- 产物 488 KB，`dist/签到.app`

## 常用命令

```bash
# 开发：只跑服务，用浏览器看
node server/index.mjs            # WB_DEV=1 会打印 token；WB_NO_BOOT_SIGN=1 跳过启动即签

# 构建 App
cd shell && bash build.sh        # 产出 dist/签到.app

# 装到应用程序
cp -R dist/签到.app /Applications/
```

## 关键实现与为什么

**为什么不是 Tauri/Electron**：本机没有 Rust 工具链，重建 Tauri 要装 rustup + 编译几百个 crate；
Electron 要 100 MB。Swift + WKWebView 只有 488 KB，且原生窗口手感更好。

**服务是子进程**：外壳启动时先探测 4290；没监听就 spawn `node server/index.mjs`，
退出时 terminate。开发时手动开着服务，App 会直接复用（不会起第二个）。

**token 防跨站**：本地端口对任何网页都可达，所以每次启动生成随机 token 塞进首页 `<meta>`，
`/api/*` 全部校验 `X-WB-Token`。别去掉这个检查。

**签到幂等**：先查 `checkin-activity-status`，已签就不再发 `daily-checkin`；
服务端对重复提交也会回「已签到」，两重保险。

**token 轮换**：`/v2/plugin/auth/token/refresh` 刷新即换发新 refresh_token，
并发刷同一个号必得 `12153`。`api.mjs` 里用 `refreshing` Map 做单飞，
刷完立刻写回 `accounts.json`。

## 图表

趋势图用 **Chart.js 4.6.1**（MIT，67.8k★，UMD 210KB，已 vendor 进 `web/vendor/chart.umd.min.js`，不联网）。
画法与选型表见 **`~/kb/ui-app/charts.md`**（改图表前先读那份，别自己发明令牌）。

要点：柱体必须用**实色**（`#dedee2`），不能用 rgba 半透明——网格线会从柱子里透出来；
容器要有确定高度（`#chart{height:168px}`），`maintainAspectRatio:false` 依赖它。

## 常驻与调度（2026-11-05 更新）

- **关窗 ≠ 退出**：`windowShouldClose` 里 `orderOut` 隐藏窗口返回 false；
  `applicationShouldTerminateAfterLastWindowClosed` 返回 false。
  真退出走托盘菜单「退出签到」或 ⌘Q。
- **纯菜单栏应用**：外壳 `setActivationPolicy(.accessory)`，Dock 无图标、不占 ⌘Tab，唯一入口是菜单栏 ✓。
- **托盘**：NSStatusItem +（运行时类是 `NSSceneStatusItem`；macOS 26 上
  **CGWindowList 看不到它**，别用窗口列表验证托盘是否存在——启动日志
  `/tmp/wb-tray-debug.log` 里有 `menu set` 即创建成功） `status-check.png`（黑勾透明底，isTemplate=true 自动反色）。
  菜单已移除（2026-12-20）：不挂 item.menu，button.target/action 直连 showMainWindow——
点 ✓ 直接显示主窗口（打开即自动签到+刷新）。真退出 = 窗口聚焦时 ⌘Q，或活动监视器。托盘「立即签到全部」是先 GET / 拿页面里的
  token 再 POST /api/checkin，token 轮换后天然兼容。
- **兜底时刻是数组**：`config.backup_times = ['12:00','18:00','20:00']`，
  旧的单时刻字段会自动迁移。调度规则：有账号没签 + 已过任一时刻 + 距上次运行
  ≥10 分钟 → 补签；全签完直接歇着。**10 分钟冷却**是防签失败后每 30 秒轰炸官方接口。
- **孤儿进程看门狗**：node 每 15s 查 `process.ppid === 1`，外壳被强杀时自己退出，
  不留占用 4290 的僵尸。

## 时间选择器
- 兜底时刻弹层用「滚轮列」（时/分两列 + 选中带，CSS scroll-snap，无外部库）；
  规范/选型/踩坑见 `~/kb/ui-app/components/time-picker.md`（AntD 100.7k★ / iOS / react-wheel-picker 785★ 学来）。
- 改行高要同时改 CSS 三处（.wheel 高/内边距、.wheel-item 高、.wheel-band）和 JS `TIME_ROW`。
- 调试参数：`?timepop=1` 自动开弹层，`?noanim=1` 禁动效便于截图。

## 到期预警数据源
- 必须用 free/paid-packages 的 `data.Accounts[]` 逐笔发放（credits.mjs normalizeGrants：
  CycleEndTime / CycleCapacityRemainPrecise / AccountAttributes.grantSource），
  summary 的 Packages 只是按 PackageCode 聚合的余额，会把签到每笔 100 分的到期藏掉。
- 前端 expiryItems() 优先用 `credits.grants`，旧缓存回退 packages；「N 天后」用自然日差。

## 踩过的坑

1. **`[hidden]` 被 CSS 覆盖**：`.modal-mask { display:grid }` 会盖掉 `hidden` 属性，
   弹窗永远显示。必须补 `.modal-mask[hidden] { display:none }`。
2. **占位渲染不能整卡重写**：`renderTrend` 早先把整张卡 `innerHTML` 换成占位文案，
   数据回来时 `#chart` 节点已不存在，赋值抛错 → 永远停在「正在取近 30 天用量…」。
   正确做法是只替换图表区域，保留 `#chart` / `#trendTable` 容器。
3. **图表基线不齐**：柱子和日期标签同在一个 flex 列里，没标签的列少占一行高度，
   柱子就被顶低。改成「bars 层 + axis 层」两层结构。
4. **`iconutil` 两个硬要求**：目录必须叫 `*.iconset`，且只认 10 个固定文件名
   （多一个 `icon_64x64.png` 就报 Invalid Iconset）。
5. **`open --env` 传不进 GUI 应用**：想给 App 注入环境变量不行，只能 `exec` 二进制本身。
6. **窗口标题栏与内容打架**：`titlebarAppearsTransparent + fullSizeContentView` 会让红绿灯
   压住页面顶栏；本项目改用标准标题栏 + `titleVisibility = .hidden`。

## 禁止事项

- 不要碰充值/订阅/额度接口，只做签到、领奖、只读积分
- 不要把 access_token / refresh_token 返回给前端
- 不要把服务绑到 `0.0.0.0`，也不要去掉 token 校验
- 不要和 WB-Checkin 同时刷新同一个账号的 token

## 还没做

- **账号切换**（改官方客户端登录态 + 重启客户端 + 保留会话快照）：UI 上还没按钮，
  `/api/switch` 返回 501。要做的话照 `~/Projects/wb-checkin/src-tauri/src/switch.rs`
  的流程抄：备份登录态 → 退出客户端 → 写入 → 回读校验 → 重启。
- 盲盒抽奖接口已实现（`/api/growth/lottery`），UI 未接。

## 签到日志口径

- 只记录真实签到成功（`result=ok`）和失败（`fail`）；幂等的「今日已签到」（`already`）不写 `checkin-logs.json`，但仍更新账号 `last_checkin_*` 状态用于「今日已签」徽章。
- `loadLogs()` 过滤遗留 `already` 条目，`pushLog` 落盘时自动清出。

## 积分趋势「全部」历史

- 官方 `get-user-request-usage` 单次查询跨度上限约 32 天，超过静默返回 `total: 0, data: []`（不报错！）。
- `fetchUsageHistory` 按 28 天窗口回溯（每批 4 段并行，分页拉全 pageSize=1000），尾部连续空窗口且早于最早非零日时提前停止；单次全账号刷新约 1s。
- 结果持久化到 `~/.wb-checkin/usage-history.json`（`{uid: {date: credit}}`），并兼容合并老 WB-Checkin 的 `usage-cache.json` 作为种子，保证历史只增不减。
- 前端 `trendRange` 支持数字 `7/14/30` 或 `'all'`；`avgLine` 插件读 `chart.$avg`，tooltip 通过 `chart.$dates[dataIndex]` 显示完整日期。
