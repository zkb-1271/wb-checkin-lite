# 给 Windows 电脑 WorkBuddy 的任务提示词

> 用法：把下面分隔线以内的全部内容复制，粘贴到 Windows 电脑的 WorkBuddy 对话里发送。

---

## 任务：把「签到」（多账号自动签到工具）移植到 Windows

### 背景

我有一个在 macOS 上运行的多账号每日自动签到工具（针对 WorkBuddy / CodeBuddy 账号），
GitHub 仓库：**https://github.com/zkb-1271/wb-checkin-lite**（public，MIT）。

架构分两层：
1. **服务端**（`server/`，ESM .mjs，零 npm 依赖）：本地 HTTP 服务（只听 127.0.0.1:4290），
   负责官方接口调用、账号存储、定时兜底签到；前端是 `web/` 下的原生 JS 单页（无构建步骤）。
   已用 `bun build --compile` 编译成独立二进制，朋友机器零依赖。
2. **外壳**（`shell/main.swift`）：macOS 专用（WKWebView + NSStatusItem 托盘）——**这部分在 Windows 上要重写**。

**开工前必读**（仓库里有，直接 clone 后看）：
- `.internal/AGENTS.md` —— 架构、安全边界、踩坑全集
- `.internal/接口笔记.md` —— 官方逆向接口的路径/请求头/凭证轮换细节
- `README.md` —— 功能与数据格式

### 第一步：clone 并跑通服务端

```bash
git clone https://github.com/zkb-1271/wb-checkin-lite.git
cd wb-checkin-lite/server
# 安装 bun（Windows 官方支持）：powershell -c "irm bun.sh/install.ps1 | iex"
bun build --compile --target=bun-windows-x64 index.mjs --outfile checkin-server.exe
./checkin-server.exe
```

浏览器打开 http://127.0.0.1:4290 应该能看到完整界面（数据目录会自动创建在
`%USERPROFILE%\.wb-checkin`，代码用的是 `os.homedir()`，无需改动）。
如果页面 404：编译后 `import.meta.url` 是 Bun 虚拟路径，web 目录是按
`process.execPath` 旁的 `app/web` 解析的——测试时把 `web/` 放到 exe 旁的 `app/web` 即可。

先点「添加账号」走一遍官方 OAuth 授权，然后点「全部签到」验证接口幂等
（第二次应返回「今日已签到」）。这一步通了，服务端就完全可用。

### 第二步：做 Windows 外壳（推荐 C# WinForms + WebView2，.NET 8）

对照 macOS 版 `shell/main.swift` 逐项实现：

- **托盘图标** ✓（黑白勾；仓库 `shell/AppIcon.iconset/icon_32x32.png` 可转 .ico），
  菜单两项：显示主窗口 / 立即签到全部
- **主窗口** 1180×820，WebView2 加载 http://127.0.0.1:4290；标题栏隐藏标题、
  最小 900×600、窗口位置记忆
- **关窗 = 隐藏不退出**（FormClosing 里 Hide + Cancel），真退出走托盘右键菜单或 ⌘ 等价键
- **「立即签到全部」**：先 GET / 解析 `<meta name="wb-token" content="...">` 里的 token，
  再 POST /api/checkin，body `{"id":"all"}`，带 `X-WB-Token` 头，然后弹主窗口看结果
- **进程管理**：启动时若 4290 未监听就拉起 `checkin-server.exe`（WORKINGDIR 设为 exe 所在目录），
  退出时结束子进程；若端口已被占用直接复用，不重复拉起
- **开机自启**：注册表 HKCU\Software\Microsoft\Windows\CurrentVersion\Run 写一条，
  做成设置页里的开关
- **单实例**：命名 Mutex，第二个实例激活已有窗口

### 安全红线（不许改动）

1. 服务只监听 127.0.0.1；所有 /api 请求必须校验 `X-WB-Token`（每次启动随机生成、写进首页 meta）
2. 只做签到、成长中心领奖、只读积分；**不碰充值/订阅/额度接口**
3. refresh token 是轮换制：并发刷新同一账号必得 code 12153，服务端已有单飞逻辑，别绕开
4. 前端永远拿不到 access_token / refresh_token 字段

### UI 规范（要点摘录，照此执行）

- 8pt 网格；背景 #fafafa、卡片 #ffffff、文字 #18181b / #52525b / #a1a1aa；
  边框 1px rgba(24,24,27,.08)；卡片圆角 16px、按钮 10px
- 卡片阴影：`0 1px 2px rgba(24,24,27,.04), 0 4px 20px -2px rgba(24,24,27,.05)`，禁单层大阴影、禁纯黑纯白
- 数字用 tabular-nums 右对齐；标题字距 -0.02em、行高 1.1
- 动画 240-320ms、cubic-bezier(.32,.72,0,1)；加载用骨架屏不用转圈
- 图标全站 stroke 1.5，单色

### 验收清单

1. clone → 编译 → 服务端跑通 → OAuth 添加账号 → 签到幂等
2. 外壳：托盘 ✓、主窗口、关窗隐藏、立即签到全部、开机自启开关
3. 自动兜底：服务端每 30s 检查，过 12:00/18:00/20:00 且有账号未签则补签（10 分钟冷却）
4. 产出 `dist/签到-windows.zip`：目录内含 checkin-server.exe、外壳 exe、使用说明.txt
   （写清 SmartScreen 警告怎么过：「更多信息 → 仍要运行」；首次使用怎么添加账号）
5. 把 Windows 相关改动（外壳源码放 `shell-windows/`，构建脚本放 `tools/`）push 回
   GitHub 仓库的 `windows` 分支，提交信息用中文

### 注意

- macOS 专属 API（WKWebView/NSStatusItem/NSWindow）不要照搬，只参考行为语义
- 接口是非公开逆向所得，官方改字段就失效——错误信息要原样透传，方便排查
- 遇到不确定的行为，读 `.internal/接口笔记.md`，里面有每个接口实测过的请求格式
