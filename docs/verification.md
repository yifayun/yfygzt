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

覆盖：任务状态机（含非法迁移）、智能路由分档与降级、i18n 键对齐与占位符一致。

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
- 在本机自动执行安装包时，360 主动防御 / SmartScreen 静默拦截了进程创建（安全软件策略导致），因此「静默安装 → 启动 → 卸载」这一步未能在自动化环境内完成；安装包本身构建成功、解包产物结构完整。请手动双击安装包放行后验证。

## 5. 已知限制

- AI 复审（独立 Reviewer Agent）目前只体现在路由标记与 UI 占位，尚未自动触发
- MCP 服务端、技能库、定时重跑在路线图中
- 安装包未签名；如需分发建议配置代码签名证书
- 服务仅监听本机回环地址，不支持多用户/远程协作
