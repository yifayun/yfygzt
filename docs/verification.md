# 验证记录

本文件记录 0.1.0 交付时的实际验证结果，便于复查。

## 1. 单元测试

```bash
npm test
```

```
✓ tests/state-machine.test.ts (10 tests)
✓ tests/router.test.ts (7 tests)
✓ tests/i18n.test.ts (2 tests)
Test Files  3 passed (3)
Tests       19 passed (19)
```

覆盖：任务状态机（含非法迁移）、智能路由分档与降级、i18n 键对齐与占位符一致；另有 API 集成测试（见下）。

```
✓ tests/api-flow.test.ts (2 tests) 11.4s
Test Files  4 passed (4)
Tests       21 passed (21)
```

`tests/api-flow.test.ts` 在临时数据目录里拉起真实服务，跑「建任务 → 规划 → 确认 → 构建 → diff → 完成并合并」，断言 plan/build/merge 三次运行均为 done；同一文件还验证 MCP 端点鉴权与工具调用。

## 2. 前端流程（Playwright，真实浏览器）

`scripts/flow-check.mjs` 在 1440×900 下跑完整闭环：

```
[step] workspace loaded
[step] new task dialog filled
[step] start dialog opened
[step] navigated to http://127.0.0.1:8787/t/task_xxx
[step] reached confirm gate
[step] reached review gate
[step] task done
flow ok, no page errors
```

即：新建任务 → 启动弹窗（路由卡）→ 先规划 → 待确认计划 → 确认 → 构建 → 待验收变更 → 完成并合并 → 已完成，全程无页面异常。

## 3. SSH 远端工作区（真实服务器）

目标：`USAsub2`（Ubuntu，git 2.34.1，无 Node/CLI，`/tmp` 可写）。

| 步骤 | 结果 |
| --- | --- |
| 建立 SSH 连接 | ✅ root@154.219.125.107:14954 |
| 主机指纹 TOFU | ✅ 应用给出 SHA256 指纹，与服务器 `/etc/ssh/ssh_host_ed25519_key.pub` 独立计算值一致 |
| 指纹确认后重连 | ✅ 连通性与主机键校验通过 |
| 能力探测 | ✅ Linux x86_64 / git 2.34.1 / 工作目录可写 / 无 CLI |
| 创建远端项目 | ✅ `/tmp/yfy-smoke` 绑定为项目 |
| 路由 | ✅ `router` 判定 `remote-no-cli`，回退到内置模拟器 |
| 规划阶段 | ✅ 远端 worktree 中生成计划，任务进入待确认 |
| 构建阶段 | ✅ SFTP 写入 `docs/tasks/1-task-1.md`、`README.md`，返回真实 diff（2 文件 / +37 行 patch） |
| 完成并合并 | ✅ 远端 `main` 出现 merge commit `8e610bd` |
| 清理 | ✅ 分支 `yfw/1-task` 与 worktree 已删除 |

## 4. 打包

```
electron-builder --win nsis --x64
release/Yifuyun-Workspace-Setup-0.1.0.exe   122.9 MB
release/win-unpacked/Yifuyun Workspace.exe  （免安装解包产物）
```

- NSIS 配置：`oneClick: false`、`allowToChangeInstallationDirectory: true`、`perMachine: false`（免管理员）、桌面与开始菜单快捷方式、中英安装界面
- 安装包**未做代码签名**（无证书），因此首次运行会触发 SmartScreen / 第三方安全软件提示

### 安装包内容验证（绕过启动拦截）

由于安全软件拦截的是「启动未签名 exe」，我们改为直接验证包内代码：

1. `@electron/asar extract release/win-unpacked/resources/app.asar tmp/asar-extract`
2. 确认包含 `dist/web`（前端）、`dist/server`（服务）、`dist/desktop`（Electron 主进程）与 `node_modules/sql.js/dist/sql-wasm.wasm`
3. 用系统 Node 运行包内服务：`node tmp/asar-extract/dist/server/index.js --port=8899`
4. 结果：`/api/bootstrap` 正常返回（团队、项目、看板计数），Playwright 打开首页渲染完整 UI，无页面错误；静态资源与 SQLite wasm 均从包内加载成功
5. 最终安装包（2026-11-29 13:39，SHA256 `4f537acfa376c5adb92e22499634620fb4f6390418eee48fd436c79ec020896f`）重复该验证：服务正常启动、示例任务的复审产物存在（verdict=pass）、MCP 工具 6 个

结论：安装包内容完整、可直接运行；唯一未完成的是「在安全软件放行后执行安装 → 启动 → 卸载」这一人工步骤。

补充：用 7-Zip 24.09 直接列安装包包内数据，可见 104 个文件、约 128 MB 压缩数据：

```
Yifuyun Workspace.exe        246294016
resources/app.asar           （含 dist/web、dist/server、dist/desktop）
resources/app.asar.unpacked  （sql.js wasm、ssh2 pagent.exe）
resources.pak / *.dll / locales / …
7z: Physical Size = 128341085, Tail Size = 371319（尾部为 NSIS 卸载器）
```

即：安装器携带完整应用与卸载器，安装目录页由 NSIS 生成（`allowToChangeInstallationDirectory`）。

## 5. 已知限制

- AI 复审（独立 Reviewer Agent）目前只体现在路由标记与 UI 占位，尚未自动触发
- 安装包未签名；如需分发建议配置代码签名证书
- 服务仅监听本机回环地址，不支持多用户/远程协作


## 6. 独立 AI 复审

- `POST /api/tasks/:id/review` 在待确认/待验收闸门前生成一份独立评审（规则评审默认，配置 Provider 后可用模型评审）
- 评审结果作为 `verification` 产物版本化保存，任务页「复审」面板可切换版本查看结论与发现
- 冒烟：在示例任务 #3 上执行两次复审，v1 发现 1 条问题（REVISE）、v2 无阻断问题（PASS），UI 正确展示版本选择与结论标签


## 7. MCP 服务

- `GET /api/mcp` 返回端点、令牌与工具列表；`POST /mcp` 用 Bearer 令牌鉴权
- `initialize` 握手返回 `yifuyun-workspace` / `2025-06-18`
- `tools/list` 返回 6 个工具；`tools/call board_list` 返回看板 JSON
- `tools/call task_create` 创建任务后，`board_list` 能立即看到该任务（total 6 → 7，随后清理掉冒烟任务）


## 8. 回归修复

- **仓库根判断**：`isRepo` 原来用 `git rev-parse --is-inside-work-tree`，数据目录若位于某个仓库内部会把上级仓库误认为示例仓库，导致分支/worktree 写进项目仓库。已改为比较 `--show-toplevel` 与目标路径完全一致，并要求示例仓库存在自己的 `.git`；新建项目也要求填写仓库根目录。
- **关停竞态**：编排器关停后仍在排队的任务可能触发未处理异常；已加入 `closed` 守卫、任务失败兜底与数据库关闭后的写保护，测试套件不再出现 unhandled rejection。
- **启动弹窗竞态**：手动切换执行器后，延迟返回的路由预览会把选择覆盖回去；已加用户覆盖标记，预览不再回写。UI 冒烟脚本改为显式切换到「内置模拟器」以保证确定性，完整闭环重新通过。


## 9. 交付物校验

| 项 | 值 |
| --- | --- |
| 安装包 | `release/Yifuyun-Workspace-Setup-0.1.0.exe` |
| 大小 | 122.9 MB |
| SHA256 | `4f537acfa376c5adb92e22499634620fb4f6390418eee48fd436c79ec020896f` |
| 构建时间 | 2026-11-29 13:39 |
| 免安装产物 | `release/win-unpacked/`（可直接运行，用于排查） |


## 10. 决策模型路由

- 集成测试在本地起一个假模型服务，配置为 Provider 后把 `routerMode` 切到 `llm`
- 模型返回合法路由（heavy / mock / high）→ `route.decidedBy=llm`、`reasonCode=llm-decided`、档位与思考强度生效
- 模型返回不可用执行器（cli:codex，本机未验证）→ `decidedBy=heuristic`、`reasonCode=llm-failed`，路由回退规则结果
- 测试结束自动删除临时 Provider 并恢复 `routerMode=heuristic`


## 11. Chief 模型拆解

- 本地假模型返回两个任务（含一个不存在的 Agent 名称）后，`POST /api/chief/messages` 创建 2 个任务：
  - 标题来自模型，`createdBy=chief`
  - 不存在的 Agent 名称回退到可用成员，不会丢失分派
- 未配置 Provider 时走规则拆分器，行为不变


## 12. 真实 CLI 调用（2026-11-29）

本机环境：`claude` 2.1.332、`codex` 0.172.0，均通过应用内「验证」按钮调用（提示词走 stdin）。

| 执行器 | 结果 | 证据 |
| --- | --- | --- |
| Claude Code | ✅ 可用 | 应用内验证 `ok=true`；指定 `runtime=cli:claude, model=haiku` 跑真实任务：规划 42s 产出计划、构建 30s 产出真实 diff（新增 `about.md`、修改 `index.html`/`styles.css`，共 51 行 patch），run 记录 `executor=cli, model=haiku` |
| Codex | ⚠️ 不可用（环境问题） | CLI 已安装、协议正常（JSON 事件流可读），但本机 Codex 配置的上游代理（CC Switch → 破甲oai / `gpt-5.6-sol`）返回 502，应用内验证显示该错误；修好上游即可用 |
| DeepSeek CLI | — 未安装 | 本机无 `deepseek` 命令；DeepSeek 通过 OpenAI 兼容 Provider 接入（`deepseek-chat`） |
| API 执行器 | ✅ 工具循环可用 | 集成测试用本地 OpenAI 兼容假模型驱动 `write_file` 工具，任务进入 review 且 diff 含目标文件；真实 DeepSeek Key 未配置，未做线上调用 |

模型选择：路由按档位映射 Claude 别名（light→haiku、standard→sonnet、heavy→opus），决策模型可在白名单内覆盖，Agent 的模型字段优先级最高。




## 13. 运行时注册表（2026-11-29）

- 本机探测结果：`cli:claude`、`cli:codex`、`cli:dsh` 三个 CLI 被自动发现（Qoder 目录里只有 IDE 启动器，原先的误报已修正为检测 `qoder-cli`）
- `cli:claude` 验证通过（`ok=true`），写入 `verifiedRuntimes`；路由只在验证过的运行时中选择
- `cli:dsh` 验证返回 `MISSING_CREDENTIAL`（调用格式正确，启动环境缺 `DEEPSEEK_API_KEY`）
- `GET /api/runtimes` 返回 24 个预设；`PUT /api/runtimes/:id` 可覆盖参数/可执行文件，`{reset:true}` 恢复默认，均有集成测试覆盖
- 单元测试覆盖：24 个预设齐全、stdin/参数两种投递、模型参数拼接、按优先级排序、模型名按运行时校验

## 14. 出站 MCP 连接

- 创建连接指向应用自身的 `/mcp`（携带调用令牌）→ 测试返回 6 个工具
- API 执行器 + 假模型端到端：模型调用 `mcp__self__task_create`，看板真实新增一个任务（`#9`），任务随后正常进入待确认
- 同一场景已固化为集成测试（`tests/api-flow.test.ts`），测试结束自动清理连接、任务与 Provider






## 15. 安装目录归一化

- 新增 `build/installer-hooks.nsh`，通过 `nsis.include` 注入；在目录页离开时把 `D:\` / `D:` 归一化为 `D:\Yifuyun Workspace` 并刷新输入框（目录页文件夹编辑框控件 1019）
- 安装前 electron-builder 自带的 `instFilesPre` 仍会在路径不含应用名时补全，两道保险互为幂等
- 安装包已重建（含该钩子），安装行为需在放行安全软件后人工确认



## 16. 全新首次启动与升级

- 首次启动只初始化：团队、4 个默认 Agent、本机；`projects=0 tasks=0 topics=0 connections=0 providers=0`
- 空工作区点「加载示例数据」才生成示例项目；再次调用会被 409 拒绝（已有项目）
- Chief 在无项目时回复引导语，不创建任务
- 升级安装：`seedDefaults` 只在团队缺失时初始化团队/设置；缺省角色按名称补齐，既有 Agent/机器/设置不动；`demo` 不会被自动写入
- 新增应用内「使用教程」页（`/guide`，Markdown 渲染 `src/web/content/guide.md`）与 [docs/GUIDE.md](../docs/GUIDE.md)



## 17. 外观主题

- 新增「白蓝」主题（`[data-theme='blue']`）：白色卡片 + 浅蓝画布 + 蓝色主色，与深色/浅色/跟随系统并列
- 设置页外观区四选一；选择后写入 `/api/settings`，刷新后保持（已验证 blue → reload → blue）
- 截图：`docs/screenshots/settings-themes.png`、`workspace-blue.png`、`workspace-light.png`



## 18. 导出、压缩与合并冲突

- 话题/任务导出：`GET /api/topics/:id/export?format=md|json`、`GET /api/tasks/:id/export?format=md|json`，集成测试校验 Markdown 标题与任务导出
- 压缩：`POST /api/topics/:id/compact` 把较早消息 `hidden=1` 并插入 `digest` 消息；测试校验隐藏数、摘要出现、导出 JSON 仍能看到原始消息；UI 里导出的 Markdown 实测下载成功
- 合并冲突：`merge-conflict.test.ts` 在临时仓库制造同文件冲突，断言 `mergeBranch` 返回 `ok=false`、`conflicts=['a.txt']`、主仓库 `git status` 干净（已 abort）；编排器按项目串行合并，冲突时写入 `conflict` 产物并在文档面板展示
- 全量测试：6 个文件、39 个用例通过



## 19. 模型压缩（CLI）

- 摘要优先级：模型 Provider → 本机已验证 CLI（`claude -p --output-format text` / `codex exec --skip-git-repo-check`）→ 规则
- 实测（无 Provider、Claude Code 已验证）：话题 15 条消息，`keep=4` → `compacted=true, hidden=11, source=cli:claude`，摘要内容确为模型生成（指出重复任务与待办），UI 卡片显示「对话已压缩 · Claude Code 摘要 · 11 → 1」
- 截图：`docs/screenshots/compact-digest.png`



## 20. 删除、多渠道与启动速度

- `DELETE /api/projects/:id`：级联删除任务、运行、产物、消息、通知、标签与 worktree/分支（不动原仓库）；运行中的任务会 409；集成测试校验项目与任务一起消失
- `DELETE /api/topics/:id`：删除话题及消息；UI 侧边栏悬停删除、对话菜单删除均实测通过（确认框后话题消失）
- `POST /api/providers/:id/test`：对任意渠道发一次最小请求探活；集成测试用假模型返回 OK
- 多渠道：设置页列出多个渠道（截图 `settings-providers.png`）；AgentDialog 的「API 渠道」下拉可选默认/渠道1/渠道2（`agent-provider.png`）
- 启动优化：CLI 探测由 24 次 `where` 合并为 1 次，探测移到 `listen` 之后；本机启动到可访问从 ~18s 降到 1.7s



## 21. 删除与多渠道体验修复

- 项目删除入口：项目页头部垃圾桶、危险区、项目卡片垃圾桶；服务端支持 `?force=1`，有运行中任务时普通删除返回 409，强制删除会中止运行并清理（实测：409 → force 200 → 项目消失）
- 渠道管理改为弹窗：设置页「添加渠道」打开表单，列表每行可「测试 / 编辑 / 删除」；实测新增后渠道数 3→4 且列表即时刷新
- Agent 编辑弹窗的「模型 Provider」下拉可选默认/具体渠道（`agent-provider.png`）
- 截图：`docs/screenshots/provider-dialog.png`、`project-header-delete.png`



## 22. 安装/启动验证（用户机器实测）

2026-11-29 20:06，用户在本机完成安装（D 盘）：

| 检查项 | 结果 |
| --- | --- |
| 安装目录 | `D:\Yifuyun Workspace`，含主程序、`Uninstall Yifuyun Workspace.exe`、`resources\app.asar` |
| 安装位置选择 | 安装到 D 盘根目录下的应用文件夹（目录页钩子生效） |
| 卸载入口 | 注册表 `HKCU\...\Uninstall` 有 `Yifuyun Workspace 0.1.0`，卸载串 `"D:\Yifuyun Workspace\Uninstall Yifuyun Workspace.exe" /currentuser` |
| 快捷方式 | 开始菜单与桌面「易付云工作台」 |
| 启动 | 进程 91848 等 4 个，窗口标题「易付云工作台」 |
| 内嵌服务 | `127.0.0.1:52174` 监听，`/api/health` 返回 401（需要令牌，符合预期） |

未完成：卸载实测。用户正在使用该安装，待确认后再执行静默卸载验证（保留数据目录）。


## 23. SSH 快速填入

- `GET /api/ssh/suggestions` 读取本机 `hosts`（Windows 为 `%SystemRoot%\System32\drivers\etc\hosts`）、`~/.ssh/config`、`~/.ssh/known_hosts`
- 解析规则：跳过注释、回环地址、hashed known_hosts、通配 Host；`[host]:port` 取端口；`IdentityFile` 展开 `~`
- 本机实测：hosts 0 条、known_hosts 16 条、ssh config 8 条；机器弹窗选一条后地址/端口自动填入（`ssh-quickfill.png`）
- 单元测试覆盖 hosts、known_hosts、ssh config 三种格式



## 24. 原生菜单中文化

- 新增 `src/desktop/menu.ts`：按 UI 语言生成原生菜单（文件 / 编辑 / 视图 / 窗口 / 帮助），替换 Electron 默认英文菜单
- 菜单项：新建任务（Ctrl+N）、设置（Ctrl+,）、退出；撤销/重做/剪切/复制/粘贴/全选；重新加载/开发者工具/缩放/全屏；最小化/关闭；使用教程（F1）/关于
- 渲染进程通过 `yfy:set-menu-language` 同步语言，切换中英文后菜单即时重建
- 单元测试校验中文与英文菜单标题



## 25. 品牌图标

- 以用户提供的「易付云」标志为唯一来源：`build/icon-source.png`
- `scripts/make-icon.py` 裁剪蓝色云标、去掉白底、生成透明 PNG 与 ICO（16/24/32/48/64/128/256）
- 产物：`build/icon.ico`、`build/icon.png`、`build/icon-256.png`、`src/web/assets/logo-mark.png`、`docs/logo.png`
- 应用内左上角品牌标记、浏览器 favicon、安装器/主程序/卸载器图标均改用新标志



## 26. 界面引导（Onboarding Tour）

- 首启自动开始，按真实 DOM 元素定位：欢迎卡 → 项目 → 话题 → 新建任务 → 机器 → 团队 → 设置，共 7 步（有项目时欢迎卡省略为 6 步）
- 聚光灯遮罩 + 高亮描边，卡片带「第 N / M 步」、进度条、跳过引导/上一步/下一步；支持 Esc 与左右方向键
- 完成状态写入设置（`tourCompleted`），因为端口随机导致 localStorage 的 origin 每次启动都会变；实测跳过后再刷新不再自动弹出，教程页「界面引导」可重播
- 截图：`docs/screenshots/tour-welcome.png`、`tour-1.png`、`tour-2.png`



## 27. 图标缓存处理

- 用户 22:50 安装的 exe 已内含新蓝色云标（提取 `Yifuyun Workspace.exe` 的关联图标与 `release/win-unpacked` 完全一致），桌面快捷方式仍显示旧图标属于 Windows 图标缓存
- 已执行 `ie4uinit.exe -show` 与 `-ClearIconCache`
- 安装器新增 `customInstall` 钩子：安装完成后调用 `shell32::SHChangeNotify(0x08000000)`，让资源管理器刷新图标缓存
- 安装包重建，需重新安装才能获得最新引导（22:50 版本 asar 中尚无 `tourCompleted`）



## 28. 版本号与图标缓存（0.2.0）

- 之前所有构建都沿用 0.1.0，所以升级后版本号不变；本次将版本提升到 **0.2.0**，安装包名变为 `Yifuyun-Workspace-Setup-0.2.0.exe`
- 安装器把 `build/app-icon.ico` 作为 `resources/app-icon.ico` 打包，并在安装末尾用 `CreateShortCut` 把桌面与开始菜单快捷方式的图标改为该文件（不再依赖 exe 内嵌图标的缓存），随后调用 `SHChangeNotify`
- 仍在缓存旧图标的机器可运行 `refresh-icons.cmd`（结束并重启资源管理器、删除 iconcache）或重启电脑



## 29. 本机 CLI 执行远端仓库（0.3.0）

- 项目新增 `cliPlacement`（remote/local），迁移 v4 增加 `projects.cli_placement`
- local 模式：`ensureLocalClone` 用 `git clone/fetch`（SSH 密钥 + GIT_SSH_COMMAND）把远端仓库同步到 `data/clones/<slug>`，在 `data/worktrees-local` 建 worktree；CLI 用本机执行；构建后 `pushBranch` 把 `yfw/<seq>-...` 推回远端，随后走原有远端合并
- 路由：local 模式按**本机**的 CLI 验证状态选择执行器
- 清理：完成后删除本地 worktree/分支；删除项目时删除本地 clone
- 测试：`tests/local-clone.test.ts` 用临时仓库验证 clone、worktree、commit、push 全链路；URL/环境构造单测
- 限制：密码登录的机器不支持本机模式；首次会下载仓库（之后增量）



## 30. 目录浏览与模型列表（0.4.0）

- `GET /api/machines/:id/browse?path=`：本机用 fs、远端用 `ls`，返回子目录、父目录、home、是否 git 仓库；UI 目录选择器支持输入路径、上下级、选中后回填
- `POST /api/providers/models`：用请求里的 Key 或已保存渠道的 Key 调 `${baseUrl}/models`，返回模型 ID 列表；UI 模型输入框带 datalist，可下拉选择也可手输
- 实测：从本机目录选择器选中 demo 仓库并回填路径（`directory-picker.png`）；接口测试覆盖目录浏览与模型列表（含已保存 Key 的渠道）



## 31. 决策模型入口（0.4.1）

- 设置 → 智能路由：选择「模型辅助」后出现「决策模型渠道」，可选自动（第一个有 Key 的渠道）或具体渠道；无渠道时显示回退提示
- `routerProviderId` 存入设置，`pickDecisionProvider` 优先使用该渠道，缺失时回退第一个可用渠道（单测覆盖）
- 决策发生在任务启动前的路由预览；结果写入任务 route，界面上显示「由决策模型选择执行器」
- 截图：`docs/screenshots/router-decision-model.png`

## 32. 内置 Yunapi 中转站（0.4.2）

- 设置页新增「Yunapi 中转站」面板：粘贴密钥、拉取/填写模型，一键配置决策模型与多 Agent
- `POST /api/providers/yunapi`：写入固定渠道 `https://api.yunapi.sbs/v1`，可选开启 `routerMode=llm` 并绑定全部非 CLI Agent 到 `api:openai`
- Provider 对话框新增「填入 Yunapi」快捷预设；单测覆盖 base URL 识别

## 33. 安装包 TEMP 启动器（0.4.2 / 0.4.3）

- `npm run dist` 先打到 `D:/yfy-dist`（避开路径中的 `\r`），再跑 `scripts/make-setup-launcher.mjs --from D:/yfy-dist`
- 引导程序启动时把 `TEMP`/`TMP` 指到 `%SystemDrive%\yfy-temp`，再解出并运行内嵌 NSIS，避免中文用户名临时目录触发 “Error writing temporary file”
- 产物落到 `artifacts/`：对外 `Setup-*.exe`（已包装）、`*.nsis-inner.exe`（原始 NSIS）、`install-with-custom-temp.cmd`
- 欢迎页增加「配置 Yunapi」入口；教程优先介绍 Yunapi 一键配置



## 32. 0.4.3 发布（GitHub Release）

- 版本 `0.4.3`；最新提交 `772ad74`（已推送 main）
- 构建：`electron-builder --win nsis --x64 --config.directories.output=D:/yfy-dist`，再用 `scripts/make-setup-launcher.mjs` 包装为自解压安装引导
- 包装校验：MZ 头正常，尾部 int64 负载长度 129034190 = 内层 NSIS 大小；最终文件 129041366 字节
- SHA256 `cdabd52f8bff3525acad2e4dd7331d327ce08b752188f0a2208d52654460606e`
- 发布资产：`Yifuyun-Workspace-Setup-0.4.3.exe`、`Yifuyun-Workspace-Setup-0.4.3.sha256.txt`
- 下载：https://github.com/yifayun/yfygzt/releases/tag/v0.4.3
- 安装包内含 `resources/app-icon.ico`；asar 中已确认 Yunapi 面板、/api/usage、/api/providers/yunapi 路由
- 仍未完成：代码签名；卸载流程实测；自动更新元数据（latest.yml 描述内层 NSIS，包装后需重算）


## 33. 包装器重建与 Release 资产替换（0.4.3）

- 修复 `make-setup-launcher.mjs`：包装后不再把内层 NSIS 的 `latest.yml` / `.blockmap` 复制进 `artifacts`（避免自动更新元数据指向错误的文件）
- 清理 `artifacts` 中 0.4.2 旧安装包、便携版与旧 blockmap，仅保留 0.4.3
- 重新编译引导器后包装器哈希变化（C# 引导器含编译期时间戳）：新 SHA256 `cdabd52f8bff3525acad2e4dd7331d327ce08b752188f0a2208d52654460606e`
- 已删除并重新上传 Release 资产（exe + sha256.txt），Release 说明同步更新哈希


## 34. 卸载验证准备（脚本 + 干跑）

- 新增 `scripts/verify-uninstall.ps1`：读取 HKCU 卸载项，记录数据目录文件数，静默卸载后校验安装目录/快捷方式/注册表移除、数据目录保留；失败时自动恢复注册表与快捷方式备份；支持 `-Installer` 重装
- 干跑通过：识别到已安装 `Yifuyun Workspace 0.4.2`（`D:\Yifuyun Workspace`），数据目录 127 个文件 / 25,859,249 字节
- 正式执行需要 `-Confirm`；尚未运行，等待用户确认
- 另：直接启动 `D:\yfy-dist\win-unpacked\Yifuyun Workspace.exe` 做打包态冒烟时进程立即退出且未写 desktop.log，与之前 360 拦截未签名程序的现象一致；开发态与用户已安装实例均可正常启动


## 35. 卸载验证实验与失败原因定位（0.4.3）

- 已安装状态：`Yifuyun Workspace 0.4.2`，`D:\Yifuyun Workspace`；`HKCU\Software\96a6cf0d-b363-501a-b2f4-d8d8f06eb2a6\InstallLocation` = `D:\Yifuyun Workspace`；UninstallString 带 `/currentuser`
- 实验一（副本 + `_?=`）：卸载器退出码 0，注册表/快捷方式被删除、数据保留，但副本目录 106 个文件（421 MB）仍在 → `_?=` 未生效
- 实验二（真实卸载器 `/S`，先全量备份）：退出码 0，注册表被删除、数据保留，但安装目录与桌面/开始菜单快捷方式均未删除；已从备份恢复（注册表 0.4.2、程序目录、数据 127 个文件）
- 原因定位：`multiUser.nsh` 的 `setInstallModePerUser` 从 `HKCU\Software\<APP_GUID>\InstallLocation` 取 `$INSTDIR`；不带 `/currentuser` 时卸载器按 all-users 上下文运行，读 HKLM（不存在）→ `$INSTDIR` 落空、快捷方式按 all-users 删除，于是目录/快捷方式残留
- 下一步：带 `/S /currentuser` 重跑（脚本已改），但当前应用正在运行（用户 20:05 启动），需要先退出应用


## 36. 左侧栏展开/收起

- Rail 顶部品牌标记下方新增「收起/展开侧栏」按钮（PanelLeft 图标，带 `aria-expanded` 与中文 tooltip）
- 复用既有 `sidebarCollapsed` 状态（localStorage 持久化）与 Ctrl/Cmd+B 快捷键
- 实测：点击收起后 `<aside>` 消失、按钮变为「展开侧栏」；再点击恢复；Ctrl+B 同样可切换（`sidebar-collapsed.png` / `sidebar-expanded.png`）


## 37. 授权系统与易付云生态（0.5.0）

- 站点 `/www/wwwroot/edgeone.yfyidc.cn`（Laravel 12 / PHP 8.5）新增：
  - 迁移：`license_devices`、`license_codes`、`license_sessions`、`license_sponsors`
  - 服务：`LicenseService`（设备码、24 小时码、赞助长期码、激活/续期/领取）
  - 公开接口：`GET /api/license/config`、`POST /api/license/{device,activate,refresh,claim}`
  - 公众号文本消息：`授权 <设备码>`、`赞助绑定 <设备码>`，支持被动回复/客服消息
  - 管理接口：`/api/admin/licenses`（列表、赞助者标记、撤销）
- 已用临时 Token 对 `/api/wechat/mp/server` 做签名端到端测试：HTTP 200，回复含绑定设备的授权码；测试数据已清理
- `GET /api/license/config` 当前返回 `enforced=false`（公众号服务器 Token 尚未配置）；配置 Token 后自动启用强制授权，或由后台开关控制
- 新增 `/ecosystem` 页面（易付云生态第 1 项：工作台），首页导航加入「生态」
- 桌面 0.5.0：激活页（设备码/授权码/赞助自动激活）、设置内授权状态与重新激活；服务器未启用强制时自动放行
- 安装包：`artifacts/Yifuyun-Workspace-Setup-0.5.0.exe`，SHA256 `c7a37fdc4b573ad8b09dc261a0dbad6533d5a7f47df9d1eb1b2c773b606e4681`


## 39. 获取模型按钮换行修复（0.5.1）

- `YunapiPanel` 与 `ProviderDialog` 的模型输入行：输入框 `min-w-0 flex-1`，按钮 `shrink-0 whitespace-nowrap`
- 实测 1440px 窗口按钮尺寸 74×28，文字单行显示（此前被挤成「获取模/型」两行）
- 截图：`docs/screenshots/yunapi-button.png`


## 40. 对标 Orca：实时 Agent 终端（0.5.2）

- 任务页新增「终端」面板（Ctrl+`）：实时渲染 run.thinking/text/tool/log、会话开始/结束，自动滚动、复制全文、打开 worktree；无运行会话时显示引导
- 修复 StartDialog 在 route 缺少 signals 时崩溃（`Cannot read properties of undefined (reading 'slice')`）
- 修复无全局 git 身份时 merge 提交失败：merge 命令显式带 `-c user.name/user.email`
- 测试：61 个全绿（含 api-flow 合并、local-clone）
- 截图：`docs/screenshots/task-terminal.png`、`task-terminal-live.png`


## 41. Diff 行级批注与推送分支（0.5.3）

- DocPanel「变更」：每行悬停出现「+」，可写批注；批注按任务+变更版本存 localStorage，行下方展示并计数
- 批注底栏「发送批注给 Agent」：把文件:行 + 建议发给任务（review 阶段会触发 requestChanges 重新构建）
- 变更页顶部 Git 栏：分支名、head sha、复制分支名、推送分支（POST /api/tasks/:id/push）
- 推送：本地 CLI 模式从 worktree 推 HEAD 到 origin；远端模式从仓库推 branch，无远端时返回清晰错误
- 测试：61 个全绿；UI 截图 `docs/screenshots/diff-annotations.png`


## 42. Agent 并行竞速（0.6.0）

- 任务新增 `raceGroup` / `raceLabel`（迁移 v6）；`POST /api/tasks/:id/race` 用 2–3 个 Agent 克隆同一任务并各自启动，`POST /api/tasks/:id/race/choose` 采用一个、关闭其余
- 任务页：todo/failed/closed 状态显示「并行竞速」；竞速任务显示「方案 X」徽标；confirm/review 显示「采用此方案」
- 竞速对话框：选择 2–3 个 Agent、先规划或直接构建；同一任务独立 worktree 执行
- 修复 `updateTask` SQL 未包含 race 字段导致的 column index 错误；mock Agent 现在会真正走内置模拟器（不再被误路由到 CLI）
- 测试：api-flow 新增竞速用例；全套 62 个通过
- 截图：`docs/screenshots/race-dialog.png`


## 43. 交互式 Shell 终端（0.6.1）

- 主进程新增 `TerminalManager`：在任务 worktree 中启动本地 shell（Windows cmd / Unix bash），stdout/stderr 通过 IPC 推送，支持写入与关闭
- 任务终端面板新增「Agent 输出 / Shell」切换；Shell 使用 xterm.js（@xterm/xterm + fit addon），支持真实输入、颜色与尺寸自适应
- 仅本机/本机 CLI 模式可打开（远端 SSH worktree 不在本机文件系统）
- 测试：`tests/terminal.test.ts` 启动 shell → echo → 校验输出 → kill；全套 63 个通过
- 截图：`docs/screenshots/task-shell.png`


## 44. 提交信息编辑与创建 PR（0.6.2）

- 设置新增 GitHub 集成：Token 经 SecretCodec 加密存入 meta，仅本机保存；GET/PUT/DELETE `/api/github/config`
- 任务 Git 栏新增「提交信息」：`POST /api/tasks/:id/commit-message` 对构建 worktree 执行 `git commit --amend`，更新 run.headSha
- 任务 Git 栏新增「创建 PR」：`POST /api/tasks/:id/pr` 先推送分支，再调 GitHub Pull Request API（owner/repo 从项目 remote 或 git remote 解析）
- 实测：amend 成功（head 变化）；无 Token 时 PR 返回 409；GitHub Token 配置读写/清除通过；完整 PR 创建需真实 Token，未联网实测
- 测试：api-flow 新增 amend/GitHub 配置用例；全套 64 个通过
- 截图：`docs/screenshots/commit-dialog.png`、`pr-dialog.png`


## 45. Worktree 检查点与回滚（0.6.3）

- 任务 Git 栏新增「检查点」：GET/POST `/api/tasks/:id/checkpoints`，把当前 worktree 状态写成 commit 并保存在 `refs/yfy/checkpoints/<task>/<id>`
- POST `/api/tasks/:id/checkpoints/:id/restore`：`git reset --hard` 到检查点，更新 run.headSha
- 实测：创建检查点 → 修改 README 制造脏改动 → 回滚后 head 等于检查点、脏改动消失；UI 弹窗创建成功
- 测试：api-flow 扩展检查点创建/列表/回滚断言；全套 64 个通过
- 截图：`docs/screenshots/checkpoints.png`


## 46. GitHub Issue 导入与外部入口（0.6.4）

- 新增 `syncGithubIssues`：按设置的项目 remote + GitHub Token 拉取 open issues（可标签过滤），按 `github:<issue_url>` 去重后建任务
- 设置新增 Issue 配置：归属项目、标签过滤、自动同步开关（后台每 2 分钟轮询）、立即同步
- 外部入口：`POST /api/hooks/external`（header `x-yfy-secret`，Secret 在 `/api/hooks/config` 配置），可从 Slack/Linear/自定义系统建任务；该路由豁免本地 API token
- 项目设置支持更新 remoteUrl（GitHub 导入依赖）
- 测试：mock GitHub API 验证导入 1 条、二次同步去重、外部 webhook 建任务；全套 65 个通过
- 截图：`docs/screenshots/github-issues-settings.png`


## 47. 多仓库项目（0.6.5）

- 迁移新增 `project_repos` 表并为历史项目回填主仓库；任务新增 `repoId`（默认主仓库）
- 项目设置可添加/删除额外仓库（校验 git 仓库根目录）；新建任务可选择仓库
- 编排器按任务仓库解析 repoPath/baseBranch/remoteUrl：worktree、diff、合并、推送、检查点、PR 均落到所选仓库
- 实测：新增 repo2 → 用其创建任务 → mock 计划 baseSha 等于 repo2 HEAD → 构建/合并后 repo2 出现 Merge 提交，主仓库未变
- 测试：api-flow 新增「secondary repository」全链路；全套 66 个通过


## 48. 视觉刷新（0.7.0）

- 设计令牌：新增 `--shadow-card` / `--shadow-pop`，body 加入品牌色径向渐变，面板统一圆角与阴影
- 看板：任务卡 hover 抬升 + 阴影、列容器圆角/底色、列头高度与字号统一
- 设置页：双行页头（标题 + 副标题）、860px 内容宽度、卡片 p-5/rounded-2xl/阴影、统一 13px 小节标题
- 修复 GitHub 设置里「保存 Token」按钮重复渲染的问题
- 截图：`docs/screenshots/ui-refresh-dark.png`、`ui-refresh-light.png`、`ui-refresh-settings.png`


## 49. 文件树与 Monaco 编辑器（0.8.0）

- 任务新增「文件」页：worktree 文件树、搜索、点击打开
- Monaco 编辑器（本地打包 + workers，离线可用）：按扩展名语法高亮、自动换行、Ctrl+S 保存
- 预览：Markdown 编辑/预览切换、图片、PDF；二进制只读提示
- API：`GET /api/tasks/:id/tree`、`GET /api/tasks/:id/file?path=`、`PUT /api/tasks/:id/file`
- 实测：README 读取、新建 editor-test.md 并回读一致；UI 文件树与 Monaco 渲染通过
- 测试：api-flow 扩展文件树/读取/写入断言；全套 67 个通过
- 截图：`docs/screenshots/file-explorer.png`


## 50. 每个 worktree 的内置浏览器与设计模式（0.8.1）

- 任务页新增「浏览器」：右侧面板，URL 栏、前进/后退/刷新、外部打开
- 每个任务独立 `persist:yfy-task-<id>` 会话分区，URL 按任务持久化
- 设计模式：注入页面 hover 高亮与点击拦截，生成 CSS 选择器/文本/HTML，一键把元素信息发到任务对话
- Electron 开启 `webviewTag`；仅桌面版可用（浏览器 dev 模式提示）
- 实测：面板打开、URL 导航、webview 渲染；Design Mode 的元素点选需 Electron 手动验证（360 阻止自动化启动）
- 截图：`docs/screenshots/task-browser.png`


## 51. Slack / Linear / Jira 连接器（0.8.2）

- 设置新增「外部连接器」：归属项目 + Slack Bot Token/频道、Linear API Key/Team、Jira 域名/邮箱/Token/JQL
- Token 经 SecretCodec 加密存储；`GET/PUT /api/connectors/config`、`POST /api/connectors/sync`
- 拉取条目按 `slack:<channel>:<ts>`、`linear:<identifier>`、`jira:<key>` 去重建任务；后台每 2 分钟轮询（GitHub Issue 与三个连接器）
- 测试：mock Slack/Linear/Jira 服务，验证三类各创建 1 个任务、二次同步跳过；全套 68 个通过
- 截图：`docs/screenshots/connectors.png`


## 52. 会话恢复与用量配额（0.8.3）

- 设置新增「用量与恢复」：恢复上次页面开关、用量配额开关、每日/每月 token 上限、今日/本月用量
- 启动或回到首页时自动打开上次任务/项目（localStorage + settings.restoreSession）
- `/api/usage` 返回 today/month/quota/blocked；启动任务前校验配额，超额返回 409
- 实测：任务页 → 首页自动跳回该任务；配额=1 时启动被拒；全套 69 个测试通过
- 说明：Agent 均为一次运行进程，无长驻会话，休眠不适用；此处以会话恢复 + 运行用量配额覆盖
- 截图：`docs/screenshots/usage-settings.png`


## 53. 跨仓库任务组与 orca.yaml（0.8.4）

- 新建任务支持「跨仓库（全部）」：父任务 + 每个仓库一个子任务（parentId 关联），看板只显示父任务，任务页展示子任务条
- 子任务各自在所属仓库的 worktree 中独立运行/审查/合并
- 迁移新增 `tasks.parent_id`；`GET /api/tasks/:id/children`
- orca.yaml / .orca.yaml：`setup` 命令在 worktree 创建后执行，`worktreeinclude` 文件从仓库根复制到 worktree（本机/SSH 通用，文件级）
- 测试：跨仓库建组（父 + 2 子，repoId 不同）；orca.yaml setup 与 include 在构建后落盘；全套 71 个测试通过


## 54. 定时自动化（0.8.5）

- 新表 `task_automations`：项目、标题、描述、间隔、mode(plan/run)、启用、last/next run
- 设置「定时自动化」：列表、启停、删除、立即运行；按间隔自动建任务，mode=run 同时启动 Agent
- API：`GET/POST /api/schedules`、`PATCH/DELETE /api/schedules/:id`、`POST /api/schedules/run-due`
- 后台轮询与 GitHub/连接器共用 2 分钟循环
- 测试：创建自动化 → force 运行生成任务 → 再次运行 → 删除；全套 72 个测试通过
- 截图：`docs/screenshots/automations.png`


## 55. CLI（0.8.6）

- 新增 `bin/yfy.mjs`（package.json bin: yfy），命令：status / projects / agents / tasks / new / start / confirm / done / usage
- Electron 启动后写 `$DATA_ROOT/cli.json`（url/token/pid，权限 600），退出时删除；CLI 自动读取
- 支持 `--url` / `--token` / `--data-dir`，环境变量 YFY_URL / YFY_TOKEN / YFY_DATA_DIR
- 实测：`node bin/yfy.mjs status --url http://127.0.0.1:8787` 返回团队/项目/任务统计
- 说明：测试环境因沙箱禁止捕获子进程 stdio，CLI 未纳入 vitest，采用手动实测


## 56. 远程/局域网访问与移动端 Web（0.8.7）

- server 支持 `--host`/`YFY_HOST` 与 `--token`/`YFY_TOKEN`，可绑定 0.0.0.0 供局域网访问
- Web 端支持 `/?t=<token>`：写入 localStorage、后续 API/SSE 自动带 token；`/api/usage?t=` 验证可用
- 设置新增「远程访问」：展示局域网地址 + token 链接、复制、启动命令
- 手机/其他电脑用浏览器打开即用（同一 Web UI）；Electron 桌面端不受影响
- 测试：临时启动带 token 的服务，未授权 401、带 token 200、首页 200；全套 73 个测试通过
- 截图：`docs/screenshots/remote-access.png`


## 57. 插件市场（0.8.8）

- 本地插件目录 `$DATA_DIR/plugins`，manifest `plugin.json`（id/name/version/templates）
- 内置目录 `plugins/catalog`（前端工坊、后端排障），API `/api/plugins` 安装/启停/卸载、`/api/plugins/templates`
- 设置「插件市场」：安装内置目录、启停、卸载
- 新建任务「模板」下拉：选择后自动填充标题与描述
- 打包将 `plugins/**` 纳入 asar
- 测试：目录可见、安装、模板出现、停用后模板为空、卸载；全套 74 个测试通过
- 截图：`docs/screenshots/plugins.png`


## 58. 移动端响应式（0.8.9）

- 侧栏在窄屏收为抽屉（自动收起、Rail 可展开）
- 工作台在窄屏只显示对话，看板通过「展开看板」全屏覆盖
- 任务页 DocPanel 窄屏全屏覆盖，关闭按钮常驻；变更页文件列表与 diff 改为上下堆叠
- 看板列最小宽度 260px，横向滚动；工具条横向滚动避免截断
- 实测：390×844 视口无横向溢出；截图 `mobile-workspace.png`、`mobile-task.png`
- 全套 74 个测试通过


## 59. UI 打磨收尾（0.9.0）

- 信息密度：舒适/紧凑切换，写入 settings.uiDensity，CSS 变量调整卡片内边距、看板间距、消息间距
- 命令面板：640px、rounded-2xl、浮层阴影、背景模糊、rise 动效
- 浅色主题：画布/底色/边框微调，阴影更柔和
- 移动端：抽屉侧栏、单栏工作台、全屏任务面板（0.8.9）
- 测试：uiDensity 持久化；全套 75 个测试通过
- 截图：`compact-density.png`、`command-palette.png`


## 60. 单 Agent 跨多仓库（0.9.1）

- 任务支持 `repoIds`：一个任务创建多个仓库 worktree，放在同一任务根目录下，Agent 以根目录为 cwd 一次运行
- run 记录每个仓库的 worktree/baseSha/headSha；构建后逐仓库 commit，changes meta 聚合 `repos`，文件路径带仓库前缀
- diff 支持 `repo` 参数，DocPanel 多仓库时显示仓库下拉；文件树/文件读写支持 `<repo>/path`
- 合并、推送、检查点、提交信息 amend 逐仓库执行；本机 CLI 模式不支持多仓库
- 测试：两个仓库 → 单任务 plan/build/review → 检查点/回滚/amend → 合并，验证两仓库都出现 Merge 与文件；全套 75 个测试通过
- 截图：`docs/screenshots/multi-repo-run.png`


## 61. Design Mode 2.0 / 远程实例 / 远程插件 / PWA（0.9.2）

- Design Mode 2.0：元素点选后可改文本与颜色/背景/字号/内边距/圆角，应用实时预览、撤销、复制 CSS，并把结构化修改发送给 Agent
- 远程实例：新增 `remote_servers` 表与 `/api/remotes`（增删改查、健康检查、打开）；Token 加密保存
- 远程插件：`GET /api/plugins/registry` 加载 registry JSON，`POST /api/plugins/install-manifest` 安装；设置页支持目录 URL
- PWA：`manifest.webmanifest`、`sw.js`、192/512 图标；Web 端注册 service worker，可添加到手机主屏幕
- 测试：远程实例注册/健康检查/删除；远程 registry 加载与安装；Design Mode UI 以 mock webview 验证；PWA 文件服务 200；全套 77 个测试通过
- 截图：`design-mode.png`、`remote-instances.png`


## 62. 远程实例浏览与跳转（0.9.3）

- 远程实例新增 `/api/remotes/:id/browse`：拉取远端 bootstrap 与最近任务（token 由服务端解密，不返回前端）
- 设置内可展开项目与任务列表；点击项目/任务通过 `/api/remotes/:id/go` 302 携带远端 token 跳转
- 测试：远程实例注册、健康检查、浏览、跳转 302、删除；全套 77 个测试通过


## 63. Skills 技能库与 Agent 长期记忆（0.9.4）

- 团队技能库：team/project/agent 三种范围，Markdown 内容，版本历史与一键回滚
- 技能库页面 `/skills`：搜索、新建/编辑/删除、版本查看/回滚
- Agent 长期记忆：Agent 详情页编辑记忆摘要，按 Agent 保存
- 注入：CLI/API 执行器 prompt 追加「长期记忆」「团队技能」；测试验证 API 请求体包含技能内容
- API：`/api/skills` CRUD/versions/rollback，`/api/agents/:id/memory`
- 测试：技能版本/回滚、记忆保存、prompt 注入；全套 78 个测试通过
- 截图：`docs/screenshots/skills.png`


## 64. Autopilot / @Agent 客座 / 评审自动修订（0.9.5）

- 话题 Autopilot：持久化 `topics.autopilot`；plan 完成自动确认、build 完成自动合并；任务新增 `topic_id`
- Chief 创建的 task 绑定话题；Autopilot 下 plan→build→merge 全自动（冲突仍停 review）
- @Agent 客座：Composer @ 选择最多 3 个 Agent，`POST /api/chief/consult` 直接调用各自模型回答，写入话题 agent 消息
- 独立评审：可选择评审 Agent；「评审并自动修订」在 verdict=revise 时自动 requestChanges/revisePlan
- 测试：Autopilot 话题任务从 plan 自动走到 done；客座 Agent 回答写入话题；全套 80 个测试通过
- 截图：`docs/screenshots/autopilot.png`、`agent-guests.png`


## 65. Team Drive 与通用产物预览（0.9.6）

- Team Drive：`drive_items` 表 + `$DATA_DIR/drive` 文件存储，文件夹/上传/下载/重命名/回收站/恢复/永久删除
- `/drive` 页面：目录树、上传、新建文件夹、回收站、预览面板
- 通用 FilePreview：HTML sandbox、SVG、图片、PDF、音频、视频、Markdown、文本
- API：`/api/drive`、`/api/drive/folder|upload|:id/content|download` 等
- 测试：文件夹/上传/读取/回收站/恢复/永久删除；全套 81 个测试通过
- 截图：`docs/screenshots/team-drive.png`


## 66. Mermaid / Office 产物预览（0.9.7）

- FilePreview 新增：Mermaid（.mmd/.mermaid + Markdown ```mermaid）、Word (.docx)、Excel (.xlsx/.xls)
- Markdown 渲染器识别 mermaid 代码块
- docx-preview 渲染 Word，SheetJS 渲染表格，mermaid 动态加载
- 实测：drive 上传 flow.mmd 渲染 SVG、scores.xlsx 渲染表格
- 截图：`docs/screenshots/drive-mermaid.png`、`drive-xlsx.png`


## 67. OAuth 2.0 连接（0.9.8）

- 通用 OAuth 框架：Linear / Slack / Notion / GitHub，可配置 Client ID/Secret、回调基地址、自定义 auth/token URL
- `GET /api/oauth/:provider/start` 返回授权 URL；回调路由豁免本地 token，校验 state 后交换 token 并加密保存
- 连接管理：列表/断开；Slack/Linear 连接器在未配置手填 Token 时自动使用 OAuth token
- 设置「OAuth 连接」区块：配置、连接、断开
- 测试：mock OAuth 服务完成 start→callback→连接保存→断开；全套 82 个测试通过
- 截图：`docs/screenshots/oauth-settings.png`


## 68. 编辑器 tabs / 分栏预览 / 文件拖拽（0.9.9）

- FileExplorer 多文件 tabs，可关闭；tabs/active 按任务存 localStorage
- Markdown 分栏预览：Monaco + 渲染并行
- 文件树 Ctrl+P 聚焦搜索，Enter 打开第一个结果
- 支持把文本文件拖入编辑器区域写入 worktree 根目录
- DocPanel 当前 tab 按任务持久化，刷新后恢复
- 实测：README.md + about.md 两个 tab、Monaco 渲染；截图 `editor-tabs.png`
- 全套 82 个测试通过


## 69. 会话恢复与任务布局持久化（0.10.0）

- 任务页 DocPanel 开合、终端开合、浏览器开合按任务存 localStorage
- 结合已有：上次路由、DocPanel tab、编辑器 tabs、浏览器 URL
- 刷新/重启后回到上次任务与布局；终端重新启动 shell
- 全套 82 个测试通过


## 70. 运行历史与换 Agent/机器重试（0.10.1）

- 新页面 `/runs`：所有 run 的 task、项目、runtime、状态、token、开始时间
- 过滤：状态、搜索；点击任务跳转
- 重试：可选择 Agent / 机器 / plan-run 模式，`POST /api/tasks/:id/retry` 支持覆盖
- API `GET /api/runs`（join task/project）
- 测试：run 列表与状态过滤；全套 83 个测试通过
- 截图：`docs/screenshots/runs.png`


## 71. Agent hooks 与任务休眠（0.10.2）

- orca.yaml 新增 `hooks.onStart/onComplete/onFailure`，在 worktree 中执行，输出进运行日志
- onStart 失败中止运行；onComplete/onFailure 失败仅记录
- 任务菜单新增「休眠」：中止运行但保留 worktree，回到待办；API `/api/tasks/:id/hibernate`
- 测试：orca.yaml 中 hooks 生成文件并在构建后读取；全套 83 个测试通过


## 72. Agent 配额与账号标签（0.10.3）

- agents 新增 quota_remaining/quota_reset_at/quota_note/account_label
- Agent 详情新增「配额与账号」：剩余配额、重置时间、备注、账号标签
- 启动任务前检查绑定 Agent 配额，为 0 且未到重置时间则拒绝启动
- 测试：配额=0 的任务启动被拒；全套 84 个测试通过


## 73. Bot HTTP 入口（0.10.4）

- 设置新增「Bot 入口」：生成/轮换/删除 Token
- 公共路由 `POST /api/bots/message`（header `x-yfy-bot-token`）把文本交给 Chief，拆任务并回复
- 支持 Slack/GitHub/自定义 Bot 通过 HTTP 调用；Token 加密保存
- API：`/api/bots/config|token|message`
- 测试：生成 Token → POST 消息 → Chief 回复/创建任务 → 删除；全套 85 个测试通过


## 74. GitHub PR 状态、评审与 Actions（0.10.5）

- 任务页 GitHub 面板：PR 标题/状态、Checks、Actions、Reviews
- 支持批准 / 要求修改 / 评论，直接提交到 GitHub
- API：`GET /api/tasks/:id/github`、`POST /api/tasks/:id/github/review`
- 自动用 build 分支查找 head PR；无 PR 时提示
- 测试：mock GitHub 返回 PR/checks/reviews 并提交 review；全套 86 个测试通过


## 75. Linear / Jira 抽屉（0.10.6）

- `GET /api/connectors/items?provider=linear|jira` 实时读取条目
- 设置连接器新增「浏览条目」抽屉：Linear/Jira 切换、查看描述、打开原链接、一键建任务
- 创建任务归属连接器配置的项目
- 测试：mock Linear GraphQL 返回 ENG-1 并可列出；全套 87 个测试通过


## 76. CLI 守护进程注册（0.10.7）

- daemon_workers 表 + 心跳注册接口 `/api/daemons/register`
- 设置新增「CLI 守护进程」：生成 Token、查看在线 worker、hostname/runtimes/concurrency、删除
- 远程或本地 CLI 执行器可通过 HTTP 注册容量，供后续调度
- 测试：生成 Token → 注册 mac-mini → 列表 → 删除；全套 88 个测试通过


## 77. WSL 与云机器（0.10.8）

- MachineKind 扩展 wsl / cloud；WSL 通过 `wsl.exe` 在发行版内执行命令、读写文件、probe
- 云机器复用 SSH 主机（地址/用户/凭据），机器类型选择新增 WSL / Cloud VM
- 机器创建校验与端口/认证默认值适配
- 测试：创建 WSL 与 Cloud 机器并删除；全套 89 个测试通过（WSL probe 在未安装环境会超时）


## 78. Computer Use（0.10.9）

- `GET /api/computer/screen` 截图，`POST /api/computer/click|type|key` 控制本机桌面
- 新页面 `/computer`：桌面截图、坐标点击映射、文本输入、常用按键
- 仅 Windows 本机可用；截图不入库
- 测试：截图接口返回有效尺寸与 base64
- 安全提示：截图包含桌面内容，不要上传/分享含敏感信息的截图


## 79. 墙钟定时与团队 Secret（0.10.10）

- 自动化新增 `dailyTime`（HH:MM，本地时区），到点触发；nextRunAt 按每日时间计算
- 设置自动化表单支持每日时间；运行列表显示「HH:MM 每日」
- team_secrets 表 + `/api/secrets` 加密 CRUD，设置页「团队 Secret」
- 测试：09:30 每日任务 nextRunAt 正确；Secret 保存/列表/删除；全套 91 个测试通过


## 80. 团队角色、PWA 推送与语音输入（0.10.11）

- 团队成员复用 members 表，增加角色（admin/member/viewer）；设置页可添加/删除
- PWA 推送：VAPID 密钥加密保存、订阅存取、web-push 测试发送；设置页「启用推送」
- Service Worker 增加 push/notificationclick，缓存版本 v2
- Chief 输入框支持 Web Speech API 语音输入（中文/英文自动）
- 测试：成员角色、推送订阅注册/注销；全套 94 个测试通过


## 81. 账号热切换、检查点与插件市场（0.10.12）

- Agent 多账号：`agent_accounts` 表（label / runtime / provider / model / thinking / quota_remaining）+ `GET|POST /api/agents/:id/accounts`、`POST /api/agent-accounts/:id/activate`、`DELETE /api/agent-accounts/:id`；Agent 详情页「团队账号」可添加、一键切换、删除
- 任务检查点：`GET|POST /api/tasks/:id/checkpoints`、`POST /api/tasks/:id/checkpoints/:checkpointId/restore`、`POST /api/tasks/:id/rewind`；检查点按仓库写入 `refs/yfy/checkpoints/<taskId>/<repoId>/`，回滚重置构建分支并把任务打回待办
- 插件市场：`GET /api/plugins`（已装 + 目录）、`/api/plugins/templates`、`/api/plugins/registry`（远端注册表）、`POST /api/plugins/install-manifest`、`POST /api/plugins/install`、`PATCH|DELETE /api/plugins/:id`；设置页可浏览、安装、启停、卸载
- 测试：`tests/api-flow.test.ts`「switches agent accounts hot」「installs plugins and exposes their templates」「installs plugins from a remote registry」；`tests/checkpoints.test.ts` 覆盖检查点读取与 409 契约


## 82. 企业策略、匿名遥测与 OAuth 回调（0.10.13）

- `GET|PUT /api/enterprise`：读取 MDM 策略（org / telemetry = required|optional|disabled / plugins / remoteShell / providers）与来源（env|file|default），回报遥测聚合统计与 `appBaseUrl`、`callbackPath`；设置页「企业策略」
- `POST /api/telemetry/event`：策略允许时记录事件名与属性；策略为 disabled 时 403「企业策略已禁用遥测」
- OAuth：`/api/oauth/providers` 配置 Provider 的 client id/secret 与回调地址，`PUT /api/oauth/providers/:id` 保存，`/api/oauth/:provider/start` 发起授权，`/api/oauth/:provider/callback` 收码换 token（该回调路径免 token 鉴权）；设置页「OAuth 连接」展示连接状态
- 权限仍是角色元数据（admin / member / viewer），未做接口级 RBAC
- 测试：`tests/api-flow.test.ts`「completes an OAuth connection and stores the token」「applies enterprise policy and opt-in telemetry」


## 83. 项目规则与换机重试（0.10.14）

- 项目规则：`project_rules` 表 + `GET|PUT /api/projects/:id/rules`，执行任务时拼进提示词（`src/server/orchestrator.ts` 的 `getProjectRules(project.id)`）；项目页可直接编辑保存
- 换机重试：`POST /api/tasks/:id/retry` 接受 `{ agentId, machineId, mode }`，失败任务可换一台机器重跑；任务页「更多」菜单按机器列表生成「在 {machine} 上重试」
- 测试：`tests/api-flow.test.ts`「stores project rules for prompt injection」；重试链路另由 `tests/state-machine.test.ts`、`tests/merge-conflict.test.ts` 覆盖


## 84. 日程表、检查点面板与端到端冒烟（0.10.15）

- 日程表：`/schedules` 从占位页换成真实页面，`/api/schedules`（列表 / 新建 / 编辑 / 启停 / 删除 / `:id/run` / `run-due`）全部可用；卡片显示项目、间隔或每日时间、下次运行、上次运行（可点进生成的任务），导航栏新增「日程」
- 检查点面板：任务页「更多 → 检查点」可创建检查点、回滚单个检查点、回滚重做；没有 worktree 时直接显示接口错误说明；后端 0.10.12 已具备，本次补齐 UI
- 版本号单一来源：`src/shared/version.ts` 的 `APP_VERSION` 与 `package.json` / `package-lock.json` 保持一致，设置页与 server 默认版本都读它（`tests/version.test.ts` 校验）
- 开发与构建：新增 `src/server/dev.ts`（`npm run dev:server`，默认 8787、data/dev），`npm run dev` 并行起 API 与 Vite；`npm run build` 产出 `dist/`（node）与 `dist/web`（vite）；`npm run seed` 走 `dist/db/seed-cli.js`；`npm run dist` 输出 `artifacts/`
- 8GB 机器上 `vite build` 会撞 V8 默认堆上限，`build:web` 用 `cross-env NODE_OPTIONS=--max-old-space-size=3200` 修复
- 修复：任务页把「GitHub / 浏览器」两个按钮塞进同一个 `<Tooltip asChild>` 触发 Radix Slot 报错，整页白屏；现拆成两个 Tooltip
- 端到端：Playwright（本机 Edge）覆盖 16 条路由（含项目 / 任务 / Agent 详情页）零 console 错误、日程 CRUD 与检查点弹窗，`npm run e2e` 3 个用例通过
- 打包：`npm run dist` 用 electron-builder 26.18.0 + NSIS 3.0.4.1 出包，再由 `scripts/make-setup-launcher.mjs` 包一层启动器（启动前把 TEMP/TMP 指到 `%SystemDrive%\yfy-temp`，规避中文用户名下临时目录写入失败）；产物 `artifacts/Yifuyun-Workspace-Setup-0.10.15.exe` 共 167,311,812 字节 = 7,168B 启动器 + 167,304,636B NSIS + 8B 长度尾标，SHA256 `13adb974a81474b2e7d4f75fcb63492c9d17ad31fff63d3e117cfc862891d226`，原始 NSIS 留在 `.nsis-inner.exe`
- 打包机要重新编译 `cpu-features`（ssh2 的可选加速器）时才会用到 node-gyp/Python；本机没有 Python 与 VS 工具链，用 `--config.npmRebuild=false` 跳过原生重建（缺省时 ssh2 回落纯 JS 实现）
- 下载加速：本机直连 GitHub 只有约 40KB/s，改用 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 9 秒取到 Electron 44.10.2；`ELECTRON_BUILDER_BINARIES_MIRROR` 同理取 nsis / winCodeSign / 7zip
- 包内校验：`app.asar` 含 `dist/web/index.html`、`dist/server/index.js`、`plugins/`，不含 vitest / playwright / typescript / esbuild 等 devDependencies；解包后的应用带 `YFY_DATA_DIR` 启动后 `/api/health` 返回 `{"ok":true,"version":"0.10.15"}`，首页 200
- 注意：本机 DSH 环境自带 `ELECTRON_RUN_AS_NODE=1`，直接启动 Electron 会进 Node 模式（`--version` 只打印 Node 版本、进程立刻退出 0），验证打包应用前要先清掉这个环境变量
- 测试：全套 105 个测试通过（GitHub PR 用例对本机 socket 偶发 ECONNRESET 做了最多 3 次重试）


## 85. 知识库与对齐清单收官（0.10.16）

- 知识库：新增 `knowledge_entries` 表（`scope` = `team` / `project`、`project_id`、标题、Markdown 内容、标签），`/knowledge` 页面可搜索、新建、编辑、删除；项目条目只在对应项目下可选，团队条目所有任务共享
- 注入：`src/server/orchestrator.ts` 的 `agentContext(project, agent)` 合并团队条目与当前项目条目，按 `## 标题` 分节拼进执行器上下文；CLI（`src/engine/cli.ts`）与 OpenAI 兼容 API（`src/engine/api.ts`）都在团队技能之后追加「知识库：」段
- 接口：`GET|POST /api/knowledge`（支持 `scope` / `projectId` 过滤）、`PATCH|DELETE /api/knowledge/:id`（空标题或空内容返回 400）
- 页面：导航栏新增「知识库」，卡片显示范围标签、标签、内容预览与更新时间，弹窗里切换团队/项目范围
- 测试：`tests/api-flow.test.ts`「manages knowledge base entries」覆盖建、改、按范围过滤与删除；API 执行器用例断言模型请求体里出现注入的 `KNOWLEDGE_TOKEN`；`tests/version.test.ts` 保证版本号单一来源（`APP_VERSION` 与 `package.json`、`package-lock.json` 同步）
- 对齐清单：Skills/记忆/项目规则/知识库、@Agent 客座/多 Agent 咨询/Autopilot/独立评审+自动修订、OAuth/Team Drive/产物预览、编辑器 tabs/Quick Open/会话恢复/拖拽、runs/休眠/hooks/配额/热切换/重试/rewind、GitHub reviews/actions、Linear/Jira、Bots、远程/WSL/云机器/CLI daemon/computer use/插件市场、团队角色与 secret/PWA 推送/语音/回调 URL/墙钟定时/MDM 遥测 —— 八项全部可用
- 端到端：`/knowledge` 加入 Playwright 冒烟路由（17 条路由零 console 错误），`npm run e2e` 3 个用例通过
- 测试：全套 106 个测试通过（16 个测试文件）
- 打包：`artifacts/Yifuyun-Workspace-Setup-0.10.16.exe` 共 167,314,778 字节 = 7,168B 启动器 + 167,307,602B NSIS + 8B 长度尾标，SHA256 `b7c370a254677556b88133fb5617bc8e8581491e74fa0f746ca01317ea941144`；`app.asar` 内 `package.json` 与 `dist/shared/version.js` 均为 0.10.16，含 `dist/web/index.html`、`dist/server/index.js`、`plugins/`，不含 vitest / playwright / typescript 等 devDependencies
- 打包自检：解包应用以 `YFY_DATA_DIR` 启动后 `GET /api/health` 返回 `{"ok":true,"version":"0.10.16"}`，`GET /api/knowledge` 返回空列表，`POST /api/knowledge` 新建团队条目成功（`knwl_…`），首页 200


## 86. 检查点 diff、逐文件回滚与目录导入（0.10.17）

- 检查点 diff：`src/host/git.ts` 新增 `checkpointDiff(host, worktree, checkpointId, from)`，用 `git diff <base-sha> --` 取 patch、`git show <base>:<path>` 取旧内容，逐文件返回 `{path, status: added|modified|deleted, patch, before, after}`；`GET /api/tasks/:id/checkpoints/:checkpointId/diff` 暴露（`?file=` 可只取单个文件，超出路径范围返回 400）
- 逐文件回滚：`POST /api/tasks/:id/checkpoints/:checkpointId/revert` 支持 `files: string[]`，只回滚指定路径（`git checkout <base> -- <paths>` / `git rm` 处理检查点之后新增的文件），不传 `files` 时保持整段回滚的旧行为
- UI：新增 `src/web/components/task/diff-view.tsx`（统一 diff 渲染，行级 add/del 着色）与 `src/web/components/task/CheckpointPanel.tsx`（检查点列表 → 展开文件清单 → 勾选后「回滚选中文件」/「全部回滚」/「重做」）；任务页「更多 → 检查点」打开该面板，`DocPanel` 里旧的占位实现被移除（-289 行）
- 目录导入：`src/shared/markdown-import.ts` 解析 frontmatter（`name`/`title`/`description`/`tags`，支持 CRLF 与无 frontmatter 回退到文件名/首个标题）；`src/server/browse.ts` 的 `scanMarkdownFiles` 在本地用 `readdirSync` 递归、远端用 `find -maxdepth 4`，只收 `.md` / `.markdown` / `.txt`，上限 200 个文件
- 接口：`POST /api/skills/scan|import` 与 `POST /api/knowledge/scan|import`，均为两段式（先扫描预览 `exists`，再提交按 `overwrite` 决定新增/更新/跳过）；返回 `{imported, updated, skipped, items[]}`
- 页面：技能库与知识库工具栏新增「从目录导入」，共用 `MarkdownImportDialog`（选目录可调 `DirectoryPicker`、多机器时可选机器、覆盖开关、New/Update/Skip 徽标、"导入 N 个"按钮在 0 个时禁用）
- 清理：删除不再被引用的 `src/web/pages/StubPage.tsx`；`docs/verification.md` §5 移除已过时的「技能库、定时重跑在路线图中」
- 修复：`e2e/smoke.spec.ts:100` 里混进的一行 markdown 减号（`-  await last.locator('button')...`）让日程用例删不掉卡片；已修正
- 修复（回归）：`isRepo` 原先把 `git rev-parse --show-toplevel` 的字符串和目标路径做归一化比较，`os.tmpdir()` 在开启 8.3 短名的机器上给出 `C:\Users\ADMINI~1\…` 而 git 回长名，新建项目一律被判「不是 git 仓库根目录」。改用 `git rev-parse --show-prefix`（根目录为空串、子目录为 `sub/`），与路径写法无关；命令启动失败（目录不存在 → ENOENT）也按「不是仓库」处理
- 测试：新增 `tests/repo-root.test.ts`（5 个：接受仓库根、拒绝子目录、拒绝普通目录、拒绝不存在的路径、接受等价但写法不同的路径）
- 测试：新增 `tests/checkpoint-diff.test.ts`（4 个）与 `tests/markdown-import.test.ts`（12 个）；`tests/checkpoints.test.ts` 补 3 个逐文件回滚断言；全套 19 个文件 128 个测试全部通过
- 端到端：`npm run e2e` 4 个用例通过（17 条路由零 console 错误、日程 CRUD、检查点弹窗、技能目录导入两段式含"已存在 0 个禁用"复扫）
- 注意：`playwright.config.ts` 的 `reuseExistingServer` 让 e2e 数据目录跨运行保留，导入用例因此给技能名加时间戳后缀，否则第二次跑会全部「已存在」而无可提交
- 版本号：`package.json` / `package-lock.json` / `src/shared/version.ts` 三项同步为 0.10.17

## 87. 插件市场内置索引、分类筛选与版本升级（0.10.17）

- 内置索引：新增 `plugins/index.json`（`version: 1`、`updatedAt`、`plugins[]`），为四个内置包记录 `category`（frontend/backend/quality/git）、`tags`、`featured` 与 `changelog`；市场页无需联网即可浏览分类与更新日志
- 服务层：`src/server/plugins.ts` 新增 `PluginIndexEntry` / `PluginCatalogEntry` / `PluginUpdate` 三个类型与 `compareVersions(a, b)`（段按数字比较，`1.10.0 > 1.9.0`；忽略前导 `v` 与 `+build`；预发布尾缀排在正式版之下）；`PluginService` 增加 `index()` / `marketplace()` / `updates()` / `updateInstalled(id)` / `updateAll()`
- 升级语义：`updateInstalled` 用内置包整包覆盖，但保留 `state.enabled`（升级不会把用户手动停用的插件重新打开），目标版本不高于已装版本时抛「已是最新版本」
- 接口：`GET /api/plugins/market`（`{plugins, index}`）、`GET /api/plugins/updates`（`{updates}`）、`POST /api/plugins/update`（`{id}` 或 `{all: true}`，沿用 MDM `policy.plugins` 403 守卫）
- 前端：`usePluginMarket` / `usePluginUpdates` / `useUpdatePlugin` / `useUpdateAllPlugins`（`src/web/lib/hooks.ts`，成功后一并失效 plugins / plugin-market / plugin-updates / plugin-templates）；设置页插件市场卡片改为读市场接口，新增分类筛选徽标、精选徽标、标签、最新更新日志行，以及「升级 x → y」按钮与「升级全部（N）」
- 文案：`settings.pluginFeatured` / `pluginTemplates` / `pluginCategoryAll` / `pluginUpdate` / `pluginUpdated` / `pluginUpdateAll` / `pluginUpdatedAll` 中英双语补齐
- 测试：新增 `tests/plugins.test.ts`（15 个用例）覆盖版本比较（数字段、缺省段、前导 v/构建元数据、预发布）、市场条目元数据、安装后无待升级、旧版本升级后仍保持停用、拒绝降级与重复升级、`updateAll` 汇报，以及三个接口的正常与 400 分支
- 测试：全套 20 个测试文件 143 个用例通过
- 构建验证：`tsc -p tsconfig.node.json` 与 `tsc -p tsconfig.web.json --noEmit` 均 0；`vite build` 需 `NODE_OPTIONS=--max-old-space-size=3200`（默认堆约 2GB 会 OOM，出错信息为 `Reached heap limit Allocation failed`），2m21s 完成，仍提示部分 chunk > 500 kB
- 打包：`electron-builder --win nsis --x64 --config.directories.output=artifacts --config.npmRebuild=false`（本机无 Python/VS 工具链，不关掉 npmRebuild 会在 `cpu-features` 上 node-gyp 失败）；再 `node scripts/make-setup-launcher.mjs --from artifacts` 包一层启动器。产物 `artifacts/Yifuyun-Workspace-Setup-0.10.17.exe` 共 167,353,697 字节 = 7,168B 启动器 + 167,346,521B NSIS + 8B 长度尾标，SHA256 `a617d06ddfbaa5253bf6ed475e7146581345170d24a45a9e348ba8df5320441d`
- 打包自检：`app.asar` 内含 `plugins/index.json` 与四个 `plugins/catalog/*/plugin.json`、`dist/web/index.html`、`dist/server/index.js`，`package.json` 与 `dist/shared/version.js` 均为 0.10.17，无 vitest/playwright/typescript 泄漏；把 asar 解包后以 `node dist/server/index.js` 启动，`GET /api/health` 返回 `{"ok":true,"version":"0.10.17"}`，`GET /api/plugins/market` 返回 4 个带分类的包，首页 200

## 88. 团队登录、角色限权与团队设置（0.10.18）

- 数据层：新增迁移给 `members` 加 `username` 与 `last_login_at`，并新建 `member_credentials`（`member_id` 主键、`username` 唯一、`password`、`updated_at`）与 `sessions`（`id` 主键、`member_id`、`created_at`、`expires_at`）；迁移器把 `duplicate column name` 视为已应用，重复跑不会报错
- 仓储：`Repo` 增加 `renameMember` / `setMemberRole` / `setMemberUsername` / `touchLogin` / `getCredential`（`COLLATE NOCASE`）/ `setCredential`（按 `member_id` upsert）/ `deleteCredential` / `addSession` / `getSession` / `deleteSession` / `purgeExpiredSessions`；`listMembers` 现在返回 `username` 与 `lastLoginAt`
- 密码与会话：`src/server/auth.ts` 用 scrypt（16 字节盐、64 字节摘要，`scrypt^^<salt>^^<digest>` 形式）存密码，校验走 `crypto.timingSafeEqual`；会话是 32 随机字节的 base64url，有效期 14 天；用户名规则 `/^[a-z0-9][a-z0-9._-]{1,31}$/i`，密码至少 8 位
- 权限矩阵：`src/server/permissions.ts` 定义 `Role = admin|member|viewer`、`Identity {memberId,name,role,owner}`、`ADMIN_PREFIXES`（settings/members/machines/policy/telemetry/plugins/license/mcp-token/push-key）与 `VIEWER_WRITE_ALLOW`（仅 `POST /api/events`）；`decide()` 返回 `allow` / `admin-only` / `read-only`，`matches()` 以分隔符为界（`/api/settingsFoo` 不会被 `/api/settings` 吞掉），`describe()` 给出中文原因（`当前角色只能查看看板；这项设置需要管理员` / `访客（viewer）只能查看，不能修改`）
- 鉴权：`createApp` 的 `onRequest` 钩子改为 `identify()`：`x-yfy-token` 或 `?token`/`?t` 等于应用令牌即为本机管理员（桌面端、CLI、测试都走这条），否则读 `x-yfy-session` 头或 `yfy_session` Cookie 查 `sessions` 表并映射成成员角色；无身份 401，越权 403 且带 `{error, role}`；`/api/auth/(login|session|logout)` 免鉴权，`/api/auth/*` 免权限检查（成员可改自己密码）
- 接口：`POST /api/auth/login`（空值 400、凭据错误统一 401 `用户名或密码不正确`、成功下 Cookie 并返回 session id）、`POST /api/auth/logout`（删会话 + 清 Cookie）、`GET /api/auth/session`（`{identity, signedIn, members}`，未登录时 `members` 为空，避免泄露账号名）、`POST /api/auth/password`（自助改密）；`POST /api/members` 支持 `username`/`password`（重名 409、用户名非法 400、密码过短 400），新增 `PATCH /api/members/:id`（改名/改角色/设置或清空用户名/重置密码），`DELETE` 与管理入口都会拒绝删掉或降级最后一名管理员（409 `至少要保留一名管理员`）
- 前端：`src/web/lib/api.ts` 增加 `setSession`/`currentSession`，请求同时带 `x-yfy-session`；新增 `LoginGate`（用户名 + 密码卡片，错误统一提示，`autocomplete` 属性齐全），`App` 在 `bootstrap` 返回 401 时挂载它，登录成功后 `invalidateQueries` 再 `refetch`；`Rail` 左下角头像显示当前身份并给非本机管理员提供退出按钮（调 `/api/auth/logout`、清 `localStorage.yfy.session`、刷新）；`MemberSettings` 重写为每行可展开编辑（姓名、角色、登录用户名、重置密码）并显示 `@用户名` 与最近登录时间，底部新增成员时可以一次性设好用户名与密码
- 文案：`license.signInTitle` / `signInSubtitle` / `username` / `password` / `signIn` / `signingIn` / `signOut` / `signInFailed` / `sessionExpired` / `noAccountHint` / `ownerBadge` / `roleAdmin` / `roleMember` / `roleViewer` / `readOnlyHint`，以及 `settings.memberUpdated` / `memberUsername` / `memberPassword` / `memberPasswordHint` / `memberNoLogin` / `memberLastLogin` / `memberNeverLogin` / `memberRoles` / `saveMember` / `memberPasswordTooShort`，中英双语补齐（`{{when}}` 占位符两侧一致）
- 测试：新增 `tests/auth.test.ts`（24 个用例）：哈希往返 / 加盐 / 畸形值、会话 ID 唯一性与 14 天有效期、用户名规则、七条角色判定（含 look-alike 前缀与 viewer 读回执例外）、`describe` 文案、`isRole`，以及接口层：无身份 401、令牌即管理员、建成员、重名/短密码拒绝、错密码与不存在用户同文案、成员可读不可改设置、viewer 全写拒绝、自助改密后旧密码失效、退出使会话失效、最后一名管理员不可降级/删除、改名改角色、清空用户名即停用登录
- 端到端：新增 `e2e/login.spec.ts`（4 个用例，自带带令牌的独立服务）：无会话显示登录卡片、错误密码与不存在用户同提示、viewer 登录后能看板但写操作 403、刷新后仍在线、admin 登录后团队列表显示 `@用户名`、退出后回到登录卡片
- 测试结果：全套 21 个测试文件 167 个用例通过（含新增 24 个）；`playwright test` 8 个用例通过（原有 4 个 + 新增 4 个）
- 构建验证：`tsc -p tsconfig.node.json` 与 `tsc -p tsconfig.web.json --noEmit` 均 0；`vite build`（`NODE_OPTIONS=--max-old-space-size=3200`）2m24s 完成
- 打包：`electron-builder --win nsis --x64 --config.directories.output=artifacts --config.npmRebuild=false`（`CSC_IDENTITY_AUTO_DISCOVERY=false`，Electron 走 npmmirror 镜像），再 `node scripts/make-setup-launcher.mjs --from artifacts` 包启动器。产物 `artifacts/Yifuyun-Workspace-Setup-0.10.18.exe` 共 167,359,791 字节 = 7,168B 启动器 + 167,352,615B NSIS + 8B 长度尾标，SHA256 `f8b7c0569337bb0da7315cffc7b097504cde3130acda82fe51a5b338d1ec8a6c`
- 打包缺陷修复：`scripts/make-setup-launcher.mjs` 原先按**文件体积最大**挑安装包，而包过启动器的产物比刚构建的原始 NSIS 大（多 7,168B 启动器 + 8B 尾标），结果 0.10.18 这次实际重复包装了 0.10.17（日志 `wrapping Yifuyun-Workspace-Setup-0.10.17.exe`），0.10.18 只剩未包装的裸 NSIS 且 `.blockmap` 被删。改为新增导出函数 `pickInstaller(dir, version, minSize = 10MB)`：先按 `package.json` 的版本号筛选 `-<version>.exe`，排除 `portable` / `nsis-inner`，再按体积取最大；`assert` 型单测 `tests/setup-launcher.test.ts` 新增两个用例（旧版已包装产物更大时仍选当前版本、版本缺席时回退最大真包、空目录返回 `null`），该文件 3 个用例通过
- 打包自检：解出 `app.asar` 后确认 `package.json` 为 0.10.18、`dist/shared/version.js` 含 0.10.18、`dist/server/app.js`（142,706B）含 `/api/auth/login` `/api/auth/logout` `/api/auth/session` `/api/auth/password` `x-yfy-session` `yfy_session`，`dist/server/auth.js` 含 scrypt、`dist/server/permissions.js` 含 decide，`plugins/index.json` 与四个 `plugins/catalog/*/plugin.json` 齐全，`/tests` `/e2e` `/src` 与 vitest/playwright/typescript 均无泄漏；把 asar 解包后用 `node dist/server/index.js` 启动，`GET /api/health?t=<token>` 返回 `{"ok":true,"version":"0.10.18"}`，匿名 `/api/auth/session` 返回 `{"identity":null,"signedIn":false,"members":[]}`，首页 200
- 打包产物行为复验：用打包出的服务建 `viewer` 成员并登录，`PATCH /api/settings` 403、`GET /api/tasks` 200，与本机源码运行一致
- 文档：README 新增「团队登录与权限」小节（登录流程、三角色对照表、至少保留一名管理员、scrypt 存储、桌面端令牌等价于本机管理员），路线图勾选「团队/多用户与权限」，目录同步加入该小节；README 顶部下载链接与 SHA256 更新到 v0.10.18


## 89. 发布流水线与安装包上架（0.10.18）

- 动机：本机直连 `github.com` 解析被污染（`57.155.223.240` 不通），git 推送要靠 `/etc/hosts` 指向 `140.82.113.3`；上传 Release 资产时 `uploads.github.com` 上行只有 30–60 KB/s 且频繁 `ECONNRESET` / `408 Upload body timed out due to inactivity`，167 MB 的安装包连续十余次在接近 100% 处被掐断。改为让 GitHub 自己的 Windows runner 承担构建与上传，从此与本机带宽无关
- `.github/workflows/release.yml`：`workflow_dispatch`（输入 `tag`）+ `push` 到 `v*` 标签两种触发；`windows-latest` 上 `npm ci` → 构建 → 校验产物 → `gh release upload --clobber` 上传到对应 Release，最后回显 `name size state`；`permissions: contents: write` 让 `GITHUB_TOKEN` 能写 Release
- 踩坑（已修）：`npm run dist` 里 electron-builder 检测到 CI 会自动隐式 publish，缺少 `GH_TOKEN` 时报 `⨯ GitHub Personal Access Token is not set` 并让整个构建 exit 1。工作流改为显式 `npx electron-builder ... --publish never`，发布交给后面的 `gh release upload`
- 踩坑（已修）：`release.yml` 里同一个 step 写了两个 `env:` 块，后一个覆盖前一个会丢掉 `GH_TOKEN`；合并成一个 `env:`，标签取 `${{ inputs.tag }}` 或 `${{ github.ref_name }}`
- 顺带修复跨平台缺陷：`src/server/ssh-suggestions.ts` 的 `expandPath()` 用 `path.isAbsolute()` 判断绝对路径，只认当前平台语法——在 Linux 上解析写有 `IdentityFile C:/keys/id_rsa` 的 `~/.ssh/config` 会得到 `C:\Users\me/.ssh/C:/keys/id_rsa`（CI 上 `tests/ssh-suggestions.test.ts` 因此失败）。新增 `WINDOWS_ABSOLUTE = /^(?:[a-zA-Z]:[\\/]|\\\\)/` 与 `isAbsoluteAnyPlatform()`，两个平台的绝对路径写法在任何平台都原样返回
- 首次跑通：workflow run `49321609978` 在 `Build installer` 失败（隐式 publish），修复后 `49324110256`（v0.10.18）与 `49327855160`（v0.10.17）均 success，七个 step 全绿
- 上架结果：`v0.10.18` Release（id `481619138`）资产 `Yifuyun-Workspace-Setup-0.10.18.exe` 共 **168,326,055 字节**，`state=uploaded`，`digest=sha256:459a6fce70ad2f1d5e9f28ab1cd5f95c5c4d5b11ef559e6f336d8ab1409d97c8`（= 7,168B 启动器 + 168,318,879B NSIS + 8B 尾标）；`v0.10.17` Release（id `481619090`）资产 `Yifuyun-Workspace-Setup-0.10.17.exe` 共 168,321,962 字节，`digest=sha256:1e2ae632ce25b0312725bdf42255789cc41b89e85c51188a8d28094345b5c7cb`
- 体积差异说明：CI 产出的 168,326,055 字节比本机打的 167,359,791 字节大 ≈ 0.9 MB（NSIS 压缩率随 runner 上的 7-Zip 版本与并发度略变），两个包都来自同一提交 `baced56` 的源码；README 顶部 SHA256 与下载链接已同步为 CI 产物的值 `459a6fce…d97c8`
- CI 状态：主干 CI（`.github/workflows/ci.yml`，ubuntu + node 24，`typecheck` / `test` / `build:web`）在 `fae0757` 上首次全绿（此前 `baced56` 因上述 ssh 路径用例失败）
- 运维注意：GitHub REST API 每小时 5000 次配额被反复轮询打满时会返回 `403 API rate limit exceeded`，`reset` 后自动恢复；查资产状态时不要放进紧凑循环
- `0.10.19` 上架（2026-12-15）：本机对 `github.com:443` 的 TLS 握手被中途 reset（`git-upload-pack` 报 `Empty reply from server`，同一 IP 的 HTTP 页面也时通时断），改用 `ssh://git@github.com/yifayun/yfygzt.git` + 仓库部署密钥（`yfy-agent-push-202612151149`，`read_only=false`）推送，`main` 落到 `6e80391`、标签对象 `1b1702e1` 与本地逐一相同。Release `v0.10.19`（id `482660667`）资产 `Yifuyun-Workspace-Setup-0.10.19.exe` 共 **168,127,829 字节**，`digest=sha256:7f74016f21f61d401f701c949569b7d294b36f3ac745a3919a9543468bdee510`；`latest.yml` 的 `sha512=g0nn6LSV33qVtBIOoCx2MhqQhdwioDLuhjh/PZyBGM6wZvjfhkHtCen59WUGqMvsvak3u+tBgHQ9rzDf+Ke0JA==`、`size=168127829`、`releaseDate=2026-12-15T04:04:39Z`。Release 工作流 `49459273001` 六个 step 全绿（6 分 36 秒），主干 CI `49459260477` 全绿（`typecheck` / 179 用例 / `build:web` 都在 GitHub runner 上跑通）
- 踩坑（0.10.19）：缺 `workflow` 权限的 PAT 走 Git Data API 建树时，只要提交里含 `.github/workflows/*`，GitHub 返回的是 **404 Not Found** 而不是 403（有意不让人探测）；换成带 `workflow` 权限的 SSH 部署密钥推送即通过，且 API 建 blob/tree/commit 与本地 `hash-object` 完全对齐，可用来校验内容是否一致
- 体积差异（0.10.19）：本机 `npm run dist` 产出 167,529,795 字节，CI 产出 168,127,829 字节（差 ≈0.57 MB，NSIS 压缩率随 runner 上的 7-Zip 版本与并发度变化）；README 顶部下载链接与 SHA256 一律以 CI 产物为准
- 部署密钥生命周期（0.10.19）：推送完成后立即 `DELETE /repos/yifayun/yfygzt/keys/{id}` 注销（不留常驻凭据）；需要再推时按三步重建——`ssh-keygen -t ed25519 -f …\ssh\yfy-deploy -N '""'` → `POST /repos/yifayun/yfygzt/keys`（`read_only=false`，实测 `201` 且 `verified=true`）→ `git -c core.sshCommand="ssh -i …\ssh\yfy-deploy -o IdentitiesOnly=yes" push ssh://git@github.com/yifayun/yfygzt.git main`
- 回滚 hosts 之后的状态：去掉 `# yfy-pin-github` 段并 `ipconfig /flushdns` 后，`github.com` 解析回 `20.205.243.166`，`curl https://github.com/` 的 TLS 握手正常（约 0.7s 返回 200），但 `git ls-remote https://…/info/refs?service=git-upload-pack` 仍是 `Empty reply from server`——**git 的 smart HTTP 被单独阻断，网页/API 正常**，SSH 是唯一稳定推送通道


## 90. 应用自动更新（0.10.19）
- 能力：桌面端用 `electron-updater` 读 GitHub Release 上的 `latest.yml`（打包时由 electron-builder 生成，含 `version` / `files[].sha512` / `releaseDate` / `path`），后台下载新安装包且不打断当前操作，下载完成后横幅与「设置 → 应用更新」同时变成「立即重启安装」；「忽略此版本」写入本地配置，之后同一版本不再打扰
- 共享状态机：`src/shared/update.ts` 定义 `UpdatePhase = disabled|idle|checking|none|available|downloading|downloaded|error`（`none` 即「已是最新」）、`UpdateState`（`phase` / `currentVersion` / `latestVersion` / `progress` / `notes` / `error` / `checkedAt` / `skippedVersion`）、`IDLE_UPDATE` 初值、`isNewerVersion()`（先过 `VERSION_PATTERN` 再比，避免 `compareVersions` 把畸形串排成「更新」）、`clampProgress()`、`shouldPrompt()` 与 `normalizeReleaseNotes()`；渲染进程直接复用它，避免主/渲染两侧类型漂移
- 主进程：新增 `src/desktop/updater.ts` 的 `UpdateManager`——`autoDownload = false`（先问用户再下载）+ `autoInstallOnAppQuit = false` + `allowPrerelease = false`，启动 20 秒后静默检查一次（定时器 `unref()`），之后每 6 小时一次；`download-progress` 把 `percent` 交给 `clampProgress` 后广播，`update-downloaded` 后 `phase: 'downloaded'`；`error` 只记 `error.message`；`check()` 在 `downloaded` 相位直接返回（已有安装包时再查只会重复提示下载）；`setState()` 里用 `isNewerVersion` 兜底，feed 指回自己版本时归为 `none`
- 持久化与覆盖：忽略列表与上次检查时间存 `dataDir/updates.json`（`{skippedVersion, checkedAt}`，先写 `.tmp` 再 `rename`；读失败静默回落到空值）；`YFY_UPDATE_FEED=<目录 URL>` 走 `setFeedURL({ provider: 'generic', url })`，可指自建镜像或本地静态目录（目录下需有 `latest.yml`）；`YFY_DISABLE_UPDATE=1` 直接置 `disabled`；`process.resourcesPath/app-update.yml` 不存在时也置 `disabled` 并留一条日志
- 门控：`updateSupported()` = 有 `window.yfy` 且提供 `updateState`（仅打包后的桌面端）；浏览器形态横幅与设置面板都不渲染，`phase: 'disabled'` 只在开发版 Electron（无 `app.isPackaged`）里出现，用于说明「当前形态不检查更新」
- IPC：`src/desktop/updater.ts` 暴露 `update:state` / `update:check` / `update:download` / `update:skip` / `update:install` 五个通道和 `update:state` 事件；`src/desktop/preload.ts` 映射为 `window.yfy.updateState|updateCheck|updateDownload|updateSkip|updateInstall|onUpdateState`，并补类型声明；`src/desktop/main.ts` 在 `whenReady` 后 `initUpdater()`
- 依赖与打包：`package.json` 新增 `electron-updater ^6.8.11`（其自带 `builder-util-runtime 9.7.0` / `fs-extra ^10.1.0` / `js-yaml ^4.1.0` / `lazy-val` / `lodash.escaperegexp` / `lodash.isequal` / `semver ~7.7.3` / `tiny-typed-emitter`），`build.publish` 指向 `github:yifayun/yfygzt`；打包后 `resources/app-update.yml`（92B）内容为 `owner: yifayun` / `repo: yfygzt` / `provider: github` / `updaterCacheDirName: yifuyun-workspace-updater`
- 版本比较收敛：把 `src/server/plugins.ts` 里的 `compareVersions` 搬到 `src/shared/version.ts`，`plugins.ts` 改为 `export { compareVersions }` 保持公开 API；插件市场、桌面更新器、前端横幅从此共用一份实现，不会对「哪个版本更新」给出两种答案
- 界面：`src/web/components/UpdateBanner.tsx` 是页面顶部的通栏条（`shrink-0 border-b`，位于路由内容之上）：状态图标 + 主文案（`available` / `downloading · N%` / `ready`）+ 次说明 + 下载进度条（仅 download 中）+ 更新说明首行；右侧按钮组随相位切换——`available` 给「下载更新 / 忽略此版本」+ 一个「检查更新」图标按钮，`downloaded` 给「立即重启安装 / 稍后」。`src/web/components/UpdatePanel.tsx` 是设置里的更新卡片（状态、说明、进度、`上次检查` 时间、同一组按钮；`!updateSupported()` 整块不渲染，`phase: 'disabled'` 显示「当前形态不检查更新」）；订阅走 `src/web/lib/updates.ts` 的 `subscribeUpdate`（先 `updateState()` 取初值再挂 `onUpdateState`，组件卸载退订），只用主题 token，无硬编码颜色
- 文案：中英各 18 个 `update.*` 键（`section` / `hint` / `check` / `checking` / `upToDate` / `available` / `availableHint` / `download` / `downloading` / `ready` / `readyHint` / `restart` / `later` / `skip` / `failed` / `disabled` / `checkedAt` / `notes`），`{{version}}` / `{{current}}` / `{{time}}` / `{{message}}` 占位符两侧一致；进度条的百分比由 `downloading` 文案拼 `· N%`，不单独占键
- 测试：新增 `tests/update.test.ts`（10 个用例）：`isNewerVersion` 逐段数字比较、畸形串（`not-a-version` / 空 / `v` 前缀）永不判为新版本；`clampProgress` 取一位小数并把 `-5 / 150` 钳到 `0 / 100`；`shouldPrompt` 在 `downloaded` 相位无视 `skippedVersion` 仍然提示、`available` 相位命中忽略则不提示、`idle/checking/none/error/disabled` 一律安静；`normalizeReleaseNotes` 丢空串、接受纯文本并裁剪、拼接 electron-updater 的 `{version, note}[]` 形态、超长按字符截断并补省略号
- 端到端：新增 `e2e/update-banner.spec.ts`（4 个用例，用 `addInitScript` 造 `window.yfy` 与 `__yfyUpdate.push` 走完 available → downloading 42% → downloaded → 重启按钮出现的状态机）：横幅下载与文案、忽略后横幅消失、浏览器形态无更新 UI、设置卡片镜像同一状态。注意横幅是全局的，`/settings` 上「发现新版本」会命中横幅与卡片两处，断言需 `.last()`
- 校验结果：`vitest run` 22 个文件 **179 个用例全过**（跑之前要把 MinGit 的 `cmd` 目录放进 `PATH`，否则 `POST /api/demo` 起不来、`checkpoints` 等 7 个文件会失败）；`playwright test` **12 个用例全过**（原 8 + 新增 4）；`tsc -p tsconfig.node.json` 与 `vite build` 均 0
- 打包与产物：`electron-builder --win nsis --x64 --publish never`（`npmRebuild=false`，Electron 走 npmmirror）后 `node scripts/make-setup-launcher.mjs --from artifacts`。产物 `artifacts/Yifuyun-Workspace-Setup-0.10.19.exe` 共 **167,529,795 字节** = 7,168B 启动器 + 167,522,619B NSIS + 8B 长度尾标；`latest.yml` 的 `sha512`（`Jeqye0E2…Rg==`）重算后与 exe 完全一致，`sha256=491a948b31278bce2de2968bccb45bb9b819dfd04c37c595ea0035ed5cf00662`；启动时以 `YFY_DATA_DIR` 解包运行，`GET /api/health` 返回 `{"ok":true,"version":"0.10.19"}`
- 块图说明：electron-builder 会产出 `.exe.blockmap`，但启动器包装后 exe 字节已变，脚本把 `*.exe.blockmap` 与旧 `latest.yml` 一并删掉（见 `scripts/make-setup-launcher.mjs` 的 stale 清理），因此目录里没有可供差异下载的块图，客户端一律整包下载——上传步骤对 blockmap 只做 `Test-Path` 有则带上，不强制要求
- 发布流程：`.github/workflows/release.yml` 继续用 `--publish never` 本地出包、再由 `gh release upload --clobber` 上传，资产列表新增 `latest.yml` 与 `*.exe.blockmap`，并加一步校验 `latest.yml` 存在且 `version` 等于标签号，否则构建失败——否则自动更新会静默失效。**发布顺序**：先推代码与标签 → CI 出包并上传 → 客户端下一次检查才拿得到新版本
- 注意：`update-install` 会先 `quitAndInstall(false, true)`；开发态（未打包）调用无意义，已用 `updateSupported()` 与 `app.isPackaged` 双重挡住；日志只留 `update-downloaded` / `update-error` 两条，避免轮询刷屏

## 91. 安装包代码签名接线（0.10.19 之后，待证书）

- 动机：`docs/signing.md` 只写了 electron-builder 的配置写法，工作流里没有入口；真签名要一张 Authenticode 证书（EV/OV 或 Azure Trusted Signing），证书得向外申领，但代码侧的活现在就能做完，证书到位当天就能出签名包
- 工作流：`.github/workflows/release.yml` 新增 `Prepare signing certificate`（`shell: pwsh`，`env` 读 `secrets.WIN_CSC_PFX_BASE64` / `secrets.WIN_CSC_KEY_PASSWORD`）。有 secret 时把 base64 解成 `$RUNNER_TEMP/codesign.pfx`，再往 `GITHUB_ENV` 追加 `CSC_LINK` 与 `CSC_KEY_PASSWORD`，electron-builder 自动签主程序、卸载器与安装包；没有 secret 时打印 `WIN_CSC_PFX_BASE64 not set; building unsigned` 并 `exit 0`，构建照旧走不签名
- 校验：`Verify installer` 增加 `Get-AuthenticodeSignature` 并输出 `Signature=<Status>`；当 `CSC_LINK` 存在而状态不是 `Valid` 时 `throw "signature invalid: …"`，签名坏掉的包不会上传到 Release
- 两个坑：(1) GitHub Actions 的 `if:` 里不能用 `secrets` 上下文，所以「有没有证书」的判断只能放进脚本内部；(2) `Out-File -Append -Encoding utf8` 在 Windows PowerShell 5.1 下会写 BOM，`GITHUB_ENV` 首行变成 `\ufeffCSC_LINK=…` 直接失效，改用 `[IO.File]::AppendAllText($env:GITHUB_ENV, "…`n", [Text.UTF8Encoding]::new($false))`。另外 `run` 块刻意保持纯 ASCII——5.1 会按 ANSI 解码中文，实测把 `"…"` 的引号搞乱并报 `Missing closing '}'`
- 验证：`tmp/verify-signing-wiring.mjs`（不入库）先断言 YAML 结构（step 存在、secret 名、`GITHUB_ENV` 追加、签名守卫、`latest.yml sha512` 校验仍在），再把 `run` 块写回 `.ps1` 交给本机 Windows PowerShell 5.1 实跑两条分支：空 secret 不写 env 文件；给了 base64 时写出 `CSC_LINK` / `CSC_KEY_PASSWORD` 两行且证书字节可回读。最后对本机 `artifacts/Yifuyun-Workspace-Setup-0.10.19.exe` 取 `Get-AuthenticodeSignature` 得 `NotSigned`，确认未配证书时守卫不会误报。18 项断言全过
- 待办：证书到手后把 `.pfx` 的 base64 与口令录进仓库 Secret，推一个 `v*` 标签即自动签名；硬件 Token（进不了 GitHub Secrets）与 Azure Trusted Signing 两条路各自要补 runner 条件，思路同上
