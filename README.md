# 易付云工作台

> 授权与生态：[易付云生态](https://edgeone.yfyidc.cn/ecosystem)（关注公众号「易付云网络」获取 24 小时授权码，赞助后免码）
> 下载：[GitHub Releases v0.10.19](https://github.com/yifayun/yfygzt/releases/tag/v0.10.19) · `Yifuyun-Workspace-Setup-0.10.19.exe`
> SHA256 `7f74016f21f61d401f701c949569b7d294b36f3ac745a3919a9543468bdee510` · 168127829 字节

![易付云](docs/logo.png) · Yifuyun Workspace

> 面向人与 Agent 的任务驱动工作台：你定目标、做验收，总管（Chief）拆任务、分派 Agent，每个任务都走「计划 → 确认 → 构建 → 变更审阅 → 完成」的可控闭环。

- 桌面应用（Windows，可选安装目录）与浏览器两种形态，同一个内嵌服务
- 工作区既可以在本机，也可以**通过 SSH 连到服务器**（仓库、worktree、执行全部在远端）
- 执行器注册表：内置模拟器 / OpenAI 兼容 API / 24 个 CLI 预设（Claude Code、Codex、Gemini、Qwen、Cursor、Copilot、OpenCode、Grok、Devin、Droid、Cline、Amp、Kiro、Auggie、ZCode、fx、Muse、DSH 等），自动探测 + 手动验证
- 智能路由：按任务复杂度与机器能力选择执行器、思考档位，并给出可解释的理由
- 独立 AI 复审：在计划/变更闸门前由另一个 Agent 先挑问题，结论与发现可版本回看
- 内置 MCP 服务：Claude Code、Cursor 等外部客户端可以直接读写看板、启动任务
- 中英双语、四套外观（深色 / 浅色 / 白蓝 / 跟随系统）、四列看板、计划与 diff 双文档面板
- 对话导出（话题/任务，Markdown 或 JSON，含计划、diff、复审）与「压缩对话」（Provider → Claude Code/Codex → 规则摘要，逐级降级）
- 合并串行化 + 冲突检测：两个 Agent 改同一文件时自动中止合并、列出冲突文件并给出 rebase 指引
- 首次启动分步引导：高亮真实控件、进度条、可跳过/重播（不是纯文字说明）
- 项目/话题可删除（级联清理任务、运行记录、消息与 worktree，不动你的仓库）
- 内置 Yunapi 中转站（`api.yunapi.sbs`）：设置里粘贴一个密钥即可配置决策模型，并绑定多 Agent 到 OpenAI 兼容执行器
- 无限 API 渠道（Provider）：每个渠道独立 Key/模型，可单独测试；每个 Agent 绑定自己的渠道与模型
- 添加机器时可从本机 `hosts`、`~/.ssh/config`、`known_hosts` 一键填入地址/端口/用户/私钥
- 项目级 CLI 执行位置：`服务器 CLI`（远端跑）或 `本机 CLI`（本地跑，自动克隆/同步远端仓库并把分支推回服务器）
- 新建项目时可直接**浏览服务器/本机目录**选择 git 仓库；模型渠道支持**拉取模型列表**后选择或直接输入
- 定时重跑：每个工作区可建多条日程（5 段 cron 或「每 N 分钟」），自动建任务、可暂停/立即运行，并直接跳到上次运行的任务
- 检查点与回退：在任务页随时给工作区打检查点，失败后可恢复检查点，或把任务整体回退到待办重来
- 插件市场：内置索引（分类 / 标签 / 精选 / 更新日志），一键安装或升级插件包（执行器模板 + 技能），升级保留启用状态
- Agent 账号热切换：同一个 CLI 配多个账号，切换立即生效，不用重启应用
- 项目规则：每个项目可保存 AGENTS.md 式规则，建任务时自动注入提示词
- 知识库：团队级 / 项目级的背景资料与约定（Markdown + 标签），执行任务时按标题分节注入 Agent 上下文
- 企业策略与遥测：策略文件/环境变量可锁定执行器白名单与遥测级别，遥测只在 opt-in 后上报
- OAuth 回调：外部服务走授权码流程时，令牌回调后写入本机安全存储

![工作台](docs/screenshots/workspace-dark.png)

## 目录

- [它解决什么问题](#它解决什么问题)
- [安装（Windows）](#安装windows)
- [快速开始](#快速开始)
- [SSH 远端工作区](#ssh-远端工作区)
- [智能路由](#智能路由)
- [执行器](#执行器)
- [团队登录与权限](#团队登录与权限)
- [应用更新](#应用更新)
- [本地开发](#本地开发)
- [目录结构](#目录结构)
- [架构与设计文档](#架构与设计文档)
- [路线图](#路线图)
- [License](#license)

## 它解决什么问题

和单个 AI 聊天适合短任务；一旦任务需要多种技能、跑很久、还要多步验收，对话就会失控。易付云工作台把它变成**可追踪、可管理的工作流**：

| 角色 | 职责 |
| --- | --- |
| 你 | 下达目标、确认计划、审阅 diff、验收 |
| Chief（总管） | 拆解目标、分派 Agent、跟踪进度、在闸门处找你（配置 Provider 后由模型拆解，否则用规则拆分） |
| Worker Agents | 各有角色/执行器/模型/记忆，在各自任务与隔离 worktree 中并行工作 |

一个任务同一时刻只处于一个阶段：

```
待办 → 排队 → 规划 → 待确认(计划) → 构建 → 待验收(变更) → 完成
                     ↘ 失败可重试        ↘ 可退修改
```

两个人工闸门：**Confirm**（动手前看计划）、**Review**（落地前看 diff）。其余阶段自动推进。

## 安装（Windows）

安装包从 [GitHub Releases](https://github.com/yifayun/yfygzt/releases) 下载；也可以由仓库中的 `pnpm dist`（实际命令 `npm run dist`）本地构建，产物在 `artifacts/Yifuyun-Workspace-Setup-<版本>.exe`。

发布由 `.github/workflows/release.yml` 完成：在 GitHub Actions 里手动跑 `Release` 工作流并填标签（或推送 `v*` 标签），Windows runner 会构建安装包并上传到对应 Release，避免本机上行受限。

1. 双击安装包；安装向导里可以**选择安装到哪个盘/目录**（默认 `%LOCALAPPDATA%`，不需要管理员权限）
2. 安装完成后桌面与开始菜单会出现「易付云工作台」
3. 首次启动会在 `%APPDATA%\Yifuyun Workspace` 生成本地数据目录（SQLite、worktree）；**工作区是全新的**，只有默认团队、Agent 与本机，没有预置项目/任务/示例文件

### 安装位置

安装向导可以选择任意磁盘或目录。选到磁盘根目录（例如 `D:\`）时点「下一步」会自动补成 `D:\Yifuyun Workspace`（`build/installer-hooks.nsh` 里的 `.onVerifyInstDir` 钩子），不会把文件直接铺到根目录。

### 安装时报 NSIS “Error writing temporary file”

从 **0.4.2** 起，对外分发的 `Yifuyun-Workspace-Setup-*.exe` 已内嵌启动器：会先把 `TEMP`/`TMP` 指到 `%SystemDrive%\yfy-temp`（纯英文路径）再解包，避免中文用户名临时目录导致 NSIS 失败。直接双击安装包即可。

若仍被 360 等安全软件拦截临时文件写入：把安装包加入白名单，或运行同目录 `install-with-custom-temp.cmd`，或使用 `Yifuyun-Workspace-*-portable.exe` 免安装版。

> 安装包未做代码签名，Windows SmartScreen 或第三方安全软件可能提示「未知发布者」。要显示真实发行者，需要申请代码签名证书或使用 Azure Trusted Signing，步骤见 [docs/signing.md](docs/signing.md)。选择「更多信息 → 仍要运行」即可；若安全软件直接拦截，请在安全软件中放行该安装包。
>
> 应用只监听 `127.0.0.1` 上的随机端口，数据全部保存在本机，不会上传。

## 快速开始

1. 首次打开是空工作台：点「新建项目」接入你自己的 git 仓库；想先体验可以点「加载示例数据」（生成「纸上花园博客」小仓库，之后可删）
2. 打开应用：左侧是总管对话与项目/话题，右侧是四列看板（待办 / 进行中 / 待确认 / 已完成）
3. 点左上角「+」新建任务，填标题与需求，选「保存并启动」
4. 在「启动任务」里确认智能路由（可改执行器），点「先规划」
5. 总管/Agent 写完后任务进入「待确认计划」，在任务页右侧读 Plan，点「确认计划」
6. 构建完成后进入「待验收变更」，在 Changes 面板逐文件看 diff，点「完成并合并」

升级安装会保留已有数据库、项目与任务；示例数据只在空工作区手动加载。

## 使用教程

- 应用内：左侧竖条的书本图标，或欢迎页的「使用教程」
- 仓库里：[docs/GUIDE.md](docs/GUIDE.md)，按「安装 → 首次启动 → 建项目 → 选执行器 → 建任务 → 过闸门 → 合并」逐步讲解，含 SSH、MCP、常见问题

## SSH 远端工作区

「机器」页面 → 添加机器：

| 字段 | 说明 |
| --- | --- |
| 地址 / 端口 / 用户名 | 目标服务器 |
| 认证 | 私钥文件（可在桌面端选择文件）或密码，支持私钥口令 |
| 工作目录 | 远端存放 worktree 的根目录，例如 `/home/user/yifuyun-workspace` |
| 并发槽位 | 该机器同时跑几个构建 |

点「测试连接」会逐项检查：TCP/认证 → 主机指纹 → 系统与架构 → git → 工作目录可写 → CLI Agent。首次连接必须**确认 SHA256 指纹**（防止中间人），确认后写入本地 known hosts。

之后在「新建项目」里选择这台机器 + 远端仓库绝对路径即可。项目一旦绑定远端机器，git worktree、diff、合并、Agent 执行全部发生在远端；本机只负责界面与编排。

远端最低要求：SSH + git。要跑真实 CLI，需要远端已安装并登录 Claude Code / Codex（在机器卡片上点「验证」，验证命令走 stdin，不会把提示词拼进命令行）。

## 智能路由

每次启动任务都会先算一次路由（`packages/shared/router.ts`）：

- 输入：需求体量与验收点、项目代码面、跨模块/迁移/高风险关键词、历史失败、目标机器能力、已配置的 Provider
- 输出：复杂度档位（轻/中/重）、执行器、模型、思考档位、是否分离规划与执行、是否默认 AI 复审、**可读理由与信号条**
- 安全：只会选择「当前确实可用」的执行器；检测到 CLI 但尚未验证登录时，先用模拟器并提示去验证
- 决策模型：设置里可选「规则优先 / 模型辅助」；模型辅助调用已配置 Provider 给出路由，3.5 秒超时、不可用执行器、非法档位都会自动回退规则
- 覆盖：启动弹窗里可以手动改执行器，改动会记录为 `decidedBy=user`

![启动任务](docs/screenshots/workspace-light.png)


## MCP

### 服务端（入站）

应用内置一个 MCP 服务（Streamable HTTP，协议版本 2025-06-18），外部 Coding Agent 可以直接读写看板：

| 工具 | 作用 |
| --- | --- |
| `board_list` | 列出看板任务（编号、阶段、项目、Agent） |
| `task_get` | 读取任务详情、最新计划与变更文件 |
| `task_create` | 在待办里创建任务 |
| `task_start` | 启动任务（先规划 / 直接执行） |
| `task_confirm` | 确认计划，开始构建 |
| `task_complete` | 完成并（可选）合并 |

端点与令牌在「设置 → MCP 接入」里查看/复制，客户端配置形如：

```json
{
  "mcpServers": {
    "yifuyun": {
      "type": "http",
      "url": "http://127.0.0.1:8787/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```


### 连接（出站）

内置 / API 执行器也可以反过来调用外部 MCP 服务的工具：在「设置 → MCP 连接（出站）」添加名称、地址与令牌，测试通过后，该服务暴露的工具会以 `mcp__<连接名>__<工具名>` 注入模型工具列表，调用结果回传给模型。

已用应用自身的 `/mcp` 端点做过端到端验证：假模型调用 `mcp__self__task_create` 后，看板真的多出一个任务。

## 团队登录与权限

桌面端用本机令牌自动登录，不弹任何窗口；用浏览器打开局域网地址 / 隧道地址时，没有令牌可用，此时显示登录卡片：

1. 管理员在「设置 → 团队」里添加成员，填姓名、角色，以及**登录用户名 + 密码**（至少 8 位）
2. 成员用该用户名登录，拿到 14 天有效的会话 Cookie，刷新页面不用重登；点左下角头像旁的退出按钮可主动退出
3. 登录后按角色限权（服务端强制，前端隐藏按钮只是顺带）：

   | 角色 | 能做 | 不能做 |
   | --- | --- | --- |
   | `admin` 管理员 | 全部功能、改设置、管理团队 | —— |
   | `member` 成员 | 建任务、跑任务、看板、项目管理 | 改应用设置、改团队、改机器/插件/策略 |
   | `viewer` 访客 | 只读看板、任务、日志、diff | 任何写操作（上报阅读事件除外） |

4. 成员可以自己在设置里改密码；管理员可以重置任何人的密码、改角色、停用登录（清空用户名）
5. 兜底规则：团队里至少保留一名管理员，删掉最后一名管理员或把唯一管理员降级会被拒绝（409）

密码用 scrypt（16 字节盐 + 64 字节摘要）存在本机 SQLite 的 `member_credentials` 表，会话是 `sessions` 表里的一行随机 ID，会话过期按天清理。桌面端令牌（`x-yfy-token`）等价于本机管理员，不走密码。

## 应用更新

只有**打包后的 Windows 桌面端**会自查更新；浏览器形态与开发版（`npm run desktop`，Electron 未打包）都显示「当前形态不检查更新」，因为缺少可替换的安装实体。`YFY_DISABLE_UPDATE=1` 关掉启动检查，`YFY_UPDATE_FEED=<目录 URL>` 把更新源换成自建镜像（该目录下需有 `latest.yml`），适合离线验证。

1. 启动 20 秒后后台检查一次 GitHub Releases 的 `latest.yml`，之后每 6 小时一次；也可在「设置 → 应用更新」点「检查更新」
2. 有新版本时页面顶部出现通栏横幅：`下载更新` 走后台下载（带百分比进度），不阻塞使用；下载完成后横幅变为 `立即重启安装`
3. 「忽略此版本」只压制这一版的下载提示；若该版本已经下载完成，横幅依旧提示重启——忽略的是「提示」，不是「已就绪的安装包」
4. 安装是静默就地升级：`quitAndInstall` 带 `/S` 与 `--force-run`，退出后由启动器把参数透传给内嵌 NSIS，装完自动拉起新版本，工作区与数据（`%APPDATA%` 与 `YFY_DATA_DIR`）不受影响
5. 发布流程：`npm run dist` 出包后由 `scripts/make-setup-launcher.mjs` 重新生成 `artifacts/latest.yml`；`.github/workflows/release.yml` 在构建后校验 `latest.yml` 里的 `sha512` 与实际安装包一致、`version` 与标签一致，再把 exe、`latest.yml`（与 `.blockmap`）一起上传到 Release。**顺序很重要**：先推标签让 CI 出包上架，客户端下一次检查才会看到新版本

`latest.yml` 必须由我们重新生成而不是沿用 electron-builder 的那份：安装包被启动器包了一层，字节变了，原来的 `sha512` / `size` 描述的是包装前的裸 NSIS，客户端下载后会因校验失败而拒绝安装。

## 支持的 CLI

执行器注册表内置以下预设（自动探测可执行文件，找不到即视为不可用）：

Built-in (pi)、Claude Code、Codex、Grok Build、Cursor、Antigravity、Devin、GitHub Copilot、Gemini CLI、omp、OpenCode、Qwen Code、Droid、Cline、DeepSeek Harness、Hermes Agent、Qoder CLI、OpenClaw、Amp、Kiro CLI、Auggie、ZCode、fx、Muse Code、DeepSeek CLI。

- 本机实测只检测到 3 个：Claude Code、Codex、DeepSeek Harness（`qoder` 目录里只有 IDE 启动器，已从 CLI 检测中排除）
- 已验证：Claude Code 真实跑通（规划 42s、构建 30s、真实 diff）
- Codex：已安装，但本机配置的上游代理返回 502，应用内验证会原样显示该错误
- DeepSeek Harness：调用格式正确（`dsh --profile headless -`，提示词走 stdin），但当前启动环境没有 `DEEPSEEK_API_KEY`，验证会报 `MISSING_CREDENTIAL`
- 其余预设按统一的 `-p {prompt}` / stdin 约定接入，标为实验性；实际安装后如果参数不一致，可在「设置 → CLI 模板」里改可执行文件与参数（保存后重新验证），不需要改代码

## 执行器

| 执行器 | 是否需要 Key | 行为 |
| --- | --- | --- |
| 内置模拟器 | 不需要 | 按任务脚本真实写文件，因此 diff / 分支 / 合并都是真的；用于无 Key 环境验证完整闭环 |
| 任意 CLI（注册表） | 需要本机或远端已安装并登录 | 按预设模板启动，统一解析 JSONL 或纯文本；支持中止、超时、错误透传；模板可调整 |
| 模型选择 | — | Claude Code 按档位自动选 `haiku` / `sonnet` / `opus`；Agent 可覆盖模型；决策模型可在白名单内指定；Codex 使用其自身配置模型，也可由 Agent 指定；API 使用 Provider 的模型 |
| OpenAI 兼容 API | 需要 Provider | 自身实现工具循环（读写文件、执行命令），Key 只存本机并用系统密钥（DPAPI）加密 |

![变更审阅](docs/screenshots/task-changes.png)

![独立复审](docs/screenshots/task-review.png)

## 本地开发

要求：Node.js ≥ 22、git。

```bash
npm install
npm run seed         # 可选：写入示例项目（数据目录 data/dev）
npm run dev          # 浏览器开发：API :8787 + Vite :5173
npm run e2e          # Playwright 冒烟：17 条路由 + 日程 / 检查点交互
npm run desktop      # 先构建，再以 Electron 打开
npm run build        # 构建 node（tsc）与 web（vite）
npm run dist         # 生成 Windows 安装包（artifacts/）
npm test             # 单元测试（106 个：状态机 / 路由 / SSE / i18n / 检查点 / 日程 / 知识库…）
npm run typecheck    # 前后端类型检查
```

数据目录可用 `YFY_DATA_DIR` 覆盖；端口可用 `YFY_PORT` 覆盖。

前端打包默认给 Node 开到 3.2GB 堆（`build:web` 里的 `NODE_OPTIONS`），内存更小的机器请把 `--max-old-space-size` 调低到 2048 左右。

## 目录结构

```
src/
  shared/    类型、状态机、智能路由、工具函数（前后端共用）
  db/        sql.js(SQLite) 迁移、仓储、种子数据
  host/      主机抽象：LocalHost / SshHost、git 封装
  engine/    执行器（mock / cli / api）与编排器（队列、槽位、闸门）
  server/    Fastify 服务：REST、SSE、机器探测
  web/       React 前端：工作台、任务页、团队、机器、设置…
  desktop/   Electron 主进程与 preload
tests/       单元测试
e2e/         Playwright 端到端冒烟
scripts/     图标生成、安装包启动器、截图脚本
docs/        架构与设计文档、截图
```

## 架构与设计文档

- [架构说明](docs/architecture.md)
- [设计说明](docs/design.md)

## 路线图

- [x] 技能库（SKILL.md Playbook）、知识库、插件市场与定时重跑
- [x] 检查点的 diff 对比与逐文件回滚
- [x] 技能与知识条目的目录导入（扫描 Markdown，按 frontmatter 生成）
- [x] 插件市场的内置索引与版本升级
- [x] 团队/多用户与权限（浏览器登录、角色限权、密码自助修改）
- [x] 应用自动更新（GitHub Releases + `latest.yml`，桌面端检查、后台下载、重启安装）
- [ ] 代码签名安装包（需代码签名证书；CI 已接线，配上 `WIN_CSC_PFX_BASE64` / `WIN_CSC_KEY_PASSWORD` 即自动签名并校验，见 `docs/signing.md`）

## License

MIT
