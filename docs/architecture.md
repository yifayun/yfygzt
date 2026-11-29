# 架构说明

## 进程模型

```
Electron 主进程
 ├─ Fastify 服务（127.0.0.1:随机端口，一次性会话令牌）
 │   ├─ REST / API       任务、项目、机器、团队、设置
 │   ├─ SSE /api/events  运行输出、任务状态、通知、机器状态
 │   ├─ 数据库            sql.js（SQLite 文件，原子落盘）
 │   ├─ 编排器            队列、并发槽位、阶段状态机、闸门、通知
 │   ├─ 执行器            mock / CLI / OpenAI 兼容 API
 │   └─ 主机抽象          LocalHost / SshHost（ssh2：exec、流、SFTP）
 └─ BrowserWindow → http://127.0.0.1:<port>（React SPA）
```

同一个服务也能以 `node dist/server/index.js` 独立运行（浏览器形态），两者代码完全一致。桌面端多出的只有：原生目录/文件选择、系统密钥加密（DPAPI）、窗口生命周期。

设计取舍：

- **服务内嵌在主进程**：少一层 IPC，密钥与数据库只有一个所有者；所有耗时操作都是异步的，不阻塞窗口。
- **sql.js 而不是原生 SQLite**：免去 Electron ABI 重建与编译工具链依赖，打包后行为与开发一致。每次写操作做 120ms 去抖 + 原子替换（临时文件 + rename）。数据层集中在 `src/db`，将来可平移到 `node:sqlite`。
- **一次性令牌**：窗口加载带 `?t=`，前端所有 `/api` 请求带 `x-yfy-token`；服务只绑定回环地址。浏览器形态（开发者）不启用令牌。

## 核心对象

| 对象 | 说明 |
| --- | --- |
| Machine | 执行位置。`local` 或 `ssh`，带工作目录、并发槽位、能力探测、可信指纹 |
| Project | 一台机器上的一个 git 仓库 + 基线分支 + 合并策略 |
| Task | 一条工作，编号在项目内自增；同一时刻只有一个阶段 |
| Run | 一次执行（plan / build / merge），记录执行器、分支、worktree、SHA、用量 |
| Artifact | 版本化文档：Plan（Markdown）或 Changes（文件列表 + base/head SHA） |
| Message | 话题或任务内的对话/卡片/系统通知 |
| Topic | 总管的一段独立对话，带简报（目标/进展/下一步/等你） |
| Route | 某次启动的路由决策（档位、执行器、模型、理由、信号） |

数据表、迁移见 `src/db/migrations.ts`；仓储层 `src/db/repo.ts` 是唯一的 SQL 出入口。

## 任务状态机

```
            start(plan)              plan-complete            confirm
  todo ────────────────► queued ──► planning ─────────► confirm ──────► building
    ▲                       │                                        │      │
    │                       └──── start(run) ────────────────────────┘      │ build-complete
    │                                                                        ▼
    └──────── reopen ◄──────── done ◄──────────── complete ◄──────────── review
                                  ▲                                          │
                                  └────────────── merge ─────────────────────┘
                                                   request-changes ──► building
  任意运行阶段 error → failed；retry → queued
```

实现集中在 `src/shared/state-machine.ts`，HTTP 路由与编排器都只能通过它迁移；非法迁移返回 409 并给出中文原因。`confirm`/`review` 闸门会写通知、释放机器槽位。

## 执行链

1. `POST /api/tasks/:id/start` → 计算路由（或使用用户覆盖）→ 任务进入 `queued`，入队
2. 编排器按机器并发槽位出队；在目标机器上确保仓库可用，计算基线 SHA
3. `git worktree add <work_root>/<project>/task-<seq> -b yfw/<seq>-<slug> <base>`
4. 执行器在 worktree 中运行，事件经 SSE 实时回传（thinking / tool / text / log）
5. 构建结束：`git add -A && commit` → `git diff --numstat base head` 得到变更列表 → 写 Changes 产物（只存 SHA 与文件列表，patch 按需读取）
6. 闸门确认后，`git merge --no-ff`（或 squash）到基线分支；按项目设置删除分支与 worktree

所有 git 操作都经 `src/host/git.ts`，通过 Host 抽象执行，因此本地与 SSH 走同一条代码路径。

## 主机抽象

```ts
interface Host {
  exec(argv, opts)          // 参数数组，避免拼接注入
  execShell(script, opts)   // 探测、有限 shell
  spawn(argv, opts)         // 流式，带 stdin（CLI 提示词走 stdin）
  readFile / writeFile / mkdirp / rmrf / exists / stat
  probe()                   // 系统、git、node、CLI、磁盘
}
```

- `LocalHost`：`child_process`（Windows 上对 `.cmd/.bat/.ps1` 自动走 cmd/powershell 包装），git 自动探测 `GIT_BIN` → PATH → 常见安装路径（含 WorkBuddy PortableGit）。
- `SshHost`：`ssh2` 连接池与 keepalive；命令按 POSIX 规则单引号转义；文件走 SFTP；首次连接返回 `TrustRequiredError`，UI 确认 SHA256 指纹后再信任。

## 执行器

统一接口 `Runner.run(RunContext) → { plan?, summary, tokens, steps }`，通过 `emit` 上报事件。

- **MockRunner**：确定性脚本；规划阶段只读仓库生成计划，构建阶段真实写文件（文档、README 变更记录、样式），因此 diff 是真实的。
- **CliRunner**：`claude -p --output-format stream-json --verbose --permission-mode acceptEdits` 或 `codex exec --json`；提示词经 stdin 传入；解析 NDJSON 归一化为事件。
- **ApiRunner**：OpenAI 兼容 `/chat/completions` + 工具循环（list_files / read_file / write_file / delete_file / run_command），工具限定在 worktree 内，`run_command` 在远端默认需要 Agent 权限开关。

## 运行时注册表

`src/shared/runtimes.ts` 用数据描述每个 CLI：可执行文件名、提示词投递方式（stdin / `{prompt}` 参数）、参数模板、模型参数、输出解析器、优先级、是否实验性。`CliRunner` 只依赖这份数据，新增 CLI 不需要改引擎。

机器探测会并发检查所有预设的可执行文件，把 `runtime id → 路径` 存入 `capabilities.runtimes`；「验证」按钮用 stdin 发一句 `Reply with the single word: OK`，通过的运行时会进入 `verifiedRuntimes`，路由只会在验证过的运行时里选择。`runtime.overrides` 元数据允许在设置页覆盖某个预设的可执行文件与参数；探测、验证与执行都使用合并后的有效预设，因此 CLI 参数不一致时无需改代码。

## 智能路由

`src/shared/router.ts` 是纯函数，服务端 `RouteService` 提供输入：

- 项目画像：`git ls-files` 的文件数与语言数（60s 缓存）
- 机器能力：git / node / CLI 二进制 / CLI 是否已验证
- 可用性：Provider 是否配置了 Key
- 历史：该任务已运行次数与失败数

打分权重：需求 0.24、代码面 0.24、跨模块 0.20、风险 0.14、历史 0.10、环境 0.08；阈值 35 / 70 分档。

设置 `routerMode: llm` 且存在可用 Provider 时，会把任务摘要、项目规模、机器能力与规则建议交给模型做一次分类（输出 JSON）；`applyLlmDecision` 只接受白名单内的执行器与合法档位，超时/非法结果回退规则并标记 `llm-failed`。路由结果与信号条会随任务持久化，任务页可回看「为什么这样选」。

## Chief 与复审

`POST /api/chief/messages` 是编排对话的入口：命中「启动/确认/合并 #N」之类指令时直接驱动编排器；否则把目标拆成任务。配置了 Provider 时先让模型按 Agent 名单拆解（8s 超时，失败回退规则拆分器），两种路径产出的任务卡片一致。

独立复审（`POST /api/tasks/:id/review`）在同一闸门内跑一个评审人：有 Provider 且评审人 runtime 为 `api:openai` 时用模型评审，否则用确定性规则评审；结果写成 `verification` 产物（带 verdict、来源、评审人），任务页可切版本回看。

## MCP

### 服务端（入站）

应用在同一进程里注册了一个无状态 MCP 端点（`POST /mcp`，Bearer 令牌，JSON-RPC 2.0）：

- `initialize` / `ping` / `tools/list` / `tools/call`
- 工具直接复用仓储与编排器：`board_list`、`task_get`、`task_create`、`task_start`、`task_confirm`、`task_complete`
- 令牌由 `mcp.token` 元数据持久化，可在「设置 → MCP 接入」重置；端点只接受携带该令牌的请求
- 客户端通过 Streamable HTTP 消费，服务端对每个请求返回 JSON（无需 SSE 会话）

### 连接（出站）

`connections` 表保存外部 MCP 服务（名称、URL、可选令牌）。API 执行器开跑前调用 `tools/list` 汇总工具，注入为 `mcp__<slug>__<tool>`；模型发起调用时再走 `tools/call`。实现是无会话的 Streamable HTTP 客户端：每次先 `initialize`（记录 `Mcp-Session-Id`），必要时发 `initialized`，然后发目标请求；响应同时兼容 JSON 与 SSE。单个连接失败不会阻塞任务。

## 安全

- 服务仅监听 `127.0.0.1`，窗口加载带一次性令牌；API 校验令牌
- SSH 密码/私钥口令、Provider Key 加密存储：桌面端用 Electron `safeStorage`（Windows DPAPI），浏览器形态用本地 AES-256-GCM 密钥文件
- 密码与 Key 永不回传前端，只返回 `hasKey` 布尔
- 文件写入限定在 worktree 内（`safeRelative` 拒绝绝对路径与 `..`）
- 远端命令执行受 Agent 权限开关控制；日志中不打印密钥
- 主机指纹 TOFU：未确认前拒绝在远端执行任何命令
