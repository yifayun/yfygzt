import path from 'node:path';
import type { ChangesMeta } from '../shared/types';
import type { Repo } from '../db/repo';
import type { HostRegistry } from './hosts';
import { addWorktree, commitAll, currentSha, diffMeta, isRepo } from '../host/git';
import { mockReview, renderReview } from './review';
import type { Host } from '../host/types';

const INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>纸上花园 — 慢慢写，慢慢读</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <header class="site-head">
      <h1>纸上花园</h1>
      <p class="tagline">慢慢写，慢慢读。</p>
    </header>
    <main>
      <ul class="post-list">
        <li>
          <a href="posts/hello.md">你好，世界</a>
          <time>2026-11-20</time>
        </li>
        <li>
          <a href="posts/building-in-public.md">公开构建的第一周</a>
          <time>2026-11-24</time>
        </li>
      </ul>
    </main>
    <footer class="site-foot">
      <p>© 2026 纸上花园 · 用 Markdown 写作</p>
    </footer>
  </body>
</html>
`;

const STYLES_CSS = `:root {
  --paper: #faf8f3;
  --ink: #1d1b17;
  --muted: #6b665c;
  --rule: #e2ddd2;
  --accent: #2f6f5e;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font-family: "Songti SC", Georgia, "Noto Serif SC", serif;
  line-height: 1.75;
}

.site-head {
  max-width: 720px;
  margin: 0 auto;
  padding: 72px 24px 32px;
  border-bottom: 1px solid var(--rule);
}

.site-head h1 {
  margin: 0;
  font-size: 38px;
  letter-spacing: 0.02em;
}

.tagline {
  margin: 8px 0 0;
  color: var(--muted);
  font-size: 15px;
}

main {
  max-width: 720px;
  margin: 0 auto;
  padding: 24px;
}

.post-list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.post-list li {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 24px;
  padding: 16px 0;
  border-bottom: 1px dashed var(--rule);
}

.post-list a {
  color: var(--ink);
  text-decoration: none;
  font-size: 18px;
}

.post-list a:hover {
  color: var(--accent);
}

.post-list time {
  color: var(--muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.site-foot {
  max-width: 720px;
  margin: 64px auto 0;
  padding: 24px;
  border-top: 1px solid var(--rule);
  color: var(--muted);
  font-size: 13px;
}

@media (max-width: 560px) {
  .site-head {
    padding-top: 48px;
  }
  .site-head h1 {
    font-size: 30px;
  }
  pre {
    overflow-x: auto;
  }
}
`;

const README = `# 纸上花园

一个极简的静态博客原型：Markdown 写作、无构建、直接部署。

## 目录

- \`index.html\` — 首页
- \`styles.css\` — 全站样式
- \`posts/\` — Markdown 文章

## 本地预览

\`\`\`bash
npx serve .
\`\`\`
`;

const POST_HELLO = `# 你好，世界

这是第一篇文章。写作从这里开始。

- 慢一点也没关系
- 先写完，再写好
`;

const POST_PUBLIC = `# 公开构建的第一周

把过程写下来，比把结果藏起来更有意思。

## 这周做了什么

1. 想清楚博客要长什么样
2. 用最少的文件搭起首页
3. 把写作变成每天十分钟的习惯
`;

/** Creates the demo workspace on first launch so the board is never empty. */
export interface SeedOptions {
  repo: Repo;
  hosts: HostRegistry;
  dataDir: string;
}

const DEFAULT_AGENTS: {
  name: string;
  role: string;
  avatar: string;
  color: string;
  runtime: string;
  thinking: 'low' | 'medium' | 'high';
}[] = [
  {
    name: '总管',
    role: '拆解目标、分派任务、盯住每个闸门，并在关键节点向你汇报。',
    avatar: '🧭',
    color: '#A78BFA',
    runtime: 'mock',
    thinking: 'high',
  },
  {
    name: '前端工程师',
    role: '负责页面结构、样式与交互，把设计稿落成可用的界面。',
    avatar: '🎨',
    color: '#34D3B4',
    runtime: 'mock',
    thinking: 'medium',
  },
  {
    name: '后端工程师',
    role: '负责数据、接口与脚本，保证改动可测试、可回滚。',
    avatar: '🧱',
    color: '#6EA8FE',
    runtime: 'mock',
    thinking: 'medium',
  },
  {
    name: '评审官',
    role: '独立审阅计划与变更，只挑真正影响交付的问题。',
    avatar: '🔍',
    color: '#F5A524',
    runtime: 'mock',
    thinking: 'high',
  },
];

/**
 * First-run bootstrap only: team, local machine and the default agent roster.
 * Never creates a project, task, topic or demo repository — an existing install
 * keeps every record it has.
 */
export async function seedDefaults(options: SeedOptions): Promise<boolean> {
  const { repo, hosts, dataDir } = options;
  let hasTeam = true;
  try {
    repo.getTeam();
  } catch {
    hasTeam = false;
  }
  const firstRun = !hasTeam;
  if (firstRun) {
    repo.initTeam({
      id: 'team_yifuyun',
      name: '易付云 · 研发',
      charter: '先把原型跑通，再谈打磨。所有改动都走计划确认与变更审阅两个闸门。',
    });
    repo.addMember({ id: 'me', name: 'Yifayun', avatar: 'Y' });
  }

  let machine = repo.listMachines().find((item) => item.kind === 'local') ?? null;
  if (!machine) {
    machine = repo.createMachine({
      name: '本机',
      kind: 'local',
      workRoot: path.join(dataDir, 'worktrees'),
      concurrency: 3,
    });
  }
  await hosts.probe(machine.id).catch(() => undefined);

  if (repo.listAgents().length === 0) {
    for (const agent of DEFAULT_AGENTS) repo.createAgent(agent);
  }

  if (firstRun && !repo.getMeta('defaults')) {
    const chief = repo.listAgents().find((agent) => agent.name === '总管') ?? repo.listAgents()[0] ?? null;
    repo.saveSettings({
      theme: 'dark',
      language: 'zh-CN',
      chiefAgentId: chief?.id ?? null,
      routerMode: 'heuristic',
      dataDir,
      version: '0.1.0',
    });
    repo.setMeta('defaults', new Date().toISOString());
  }
  return true;
}

/** Opt-in demo workspace. Only runs when the board has no project yet. */
export async function seedDemo(options: SeedOptions): Promise<boolean> {
  const { repo, hosts, dataDir } = options;
  if (repo.listProjects().length > 0) return false;
  await seedDefaults(options);

  const machine = repo.listMachines().find((item) => item.kind === 'local') ?? repo.listMachines()[0];
  if (!machine) return false;
  const agent = (name: string, index: number) =>
    repo.listAgents().find((item) => item.name === name) ?? repo.createAgent(DEFAULT_AGENTS[index]!);
  const chief = agent('总管', 0);
  const frontend = agent('前端工程师', 1);
  const backend = agent('后端工程师', 2);
  const reviewer = agent('评审官', 3);

  const repoPath = path.join(dataDir, 'repos', 'demo-blog');
  const host = await hosts.get(machine.id);
  await ensureDemoRepo(host, repoPath);

  const project = repo.createProject({
    name: '纸上花园博客',
    slug: 'demoblog',
    icon: '📝',
    machineId: machine.id,
    repoPath,
    baseBranch: 'main',
    mergeStrategy: 'merge',
  });
  repo.createTag(project.id, '前端', '#34D3B4');
  repo.createTag(project.id, '重构', '#A78BFA');
  repo.createTag(project.id, 'SEO', '#6EA8FE');
  repo.createTag(project.id, '缺陷', '#F25F5C');

  const tags = repo.listTags(project.id);
  const tag = (name: string) => tags.find((item) => item.name === name)?.id;

  const t1 = repo.createTask({
    projectId: project.id,
    title: '搭好博客首页骨架',
    spec: '建立首页结构与基础样式：页头、文章列表、页脚，保持移动端可读。',
    agentId: frontend.id,
    origin: 'chief',
    createdBy: 'chief',
    tagIds: [tag('前端')!].filter(Boolean),
  });
  repo.updateTask(t1.id, { phase: 'done', gate: null });

  const t2 = repo.createTask({
    projectId: project.id,
    title: '为文章页加上标签归档',
    spec: '在首页增加标签入口，并为每个标签生成一个归档视图，按时间倒序列出文章。\n\n验收：\n- 首页出现标签列表\n- 点击标签能看到该标签下的文章\n- 移动端不出现横向滚动',
    agentId: frontend.id,
    origin: 'chief',
    createdBy: 'chief',
    tagIds: [tag('前端')!, tag('SEO')!].filter(Boolean),
  });
  await seedReviewTask({ repo, host, project, task: t2, machineWorkRoot: machine.workRoot, baseBranch: 'main' });

  const t3 = repo.createTask({
    projectId: project.id,
    title: '给首页加一个订阅区块',
    spec: '在文章列表下方加订阅区块：一句说明 + 邮箱输入框 + 按钮，纯静态占位即可。',
    agentId: frontend.id,
    origin: 'chief',
    createdBy: 'chief',
    tagIds: [tag('前端')!].filter(Boolean),
  });
  const planRun = repo.createRun({ taskId: t3.id, kind: 'plan', executor: 'mock', runtime: 'mock', model: null, machineId: machine.id });
  const planArtifact = repo.addArtifact({
    taskId: t3.id,
    runId: planRun.id,
    kind: 'plan',
    title: 'Plan',
    content: `# 实施计划：给首页加一个订阅区块

## 目标

在首页文章列表下方增加一个订阅区块，包含一句说明文案、邮箱输入框与提交按钮。纯静态占位，不接后端。

## 现状

- 首页结构在 \`index.html\`，样式集中在 \`styles.css\`
- 现有版式：720px 居中，页头 / 列表 / 页脚三段

## 方案

1. 在 \`main\` 末尾插入 \`section.subscribe\`，复用现有的间距与边框风格
2. 在 \`styles.css\` 增加订阅区块样式，输入框与按钮使用同一行栅格
3. 移动端断点下改为纵向排列，按钮满宽
4. 不引入任何 JS 依赖，表单不提交到后端

## 变更文件

- \`index.html\` — 新增订阅区块
- \`styles.css\` — 新增 \`.subscribe\` 样式与移动端适配

## 风险与回滚

- 风险：与页脚间距叠加，视觉上偏挤；解法是沿用 \`--rule\` 分隔线并复用 \`site-foot\` 的上边距
- 回滚：删除该 section 与对应样式即可，不影响其它页面

## 验收标准

- [ ] 首页出现订阅区块，视觉与既有版式一致
- [ ] 移动端（≤560px）不出现横向滚动
- [ ] 不引入新的构建步骤
`,
  });
  repo.updateRun(planRun.id, { status: 'done', endedAt: Date.now() - 1000 * 60 * 40, usage: { tokens: 2100, steps: 4 } });
  repo.updateTask(t3.id, { phase: 'confirm', gate: 'plan', gateSince: Date.now() - 1000 * 60 * 40, route: null });
  repo.addMessage({ scope: 'task', taskId: t3.id, role: 'user', kind: 'text', content: '在文章列表下面加个订阅区块，先做静态的。' });
  repo.addMessage({
    scope: 'task',
    taskId: t3.id,
    role: 'system',
    kind: 'plan-chip',
    content: 'plan.ready',
    meta: { artifactId: planArtifact.id, runId: planRun.id, version: 1 },
  });

  // Seed one finished independent review so the Review tab is visible on first run.
  const seededReview = mockReview({
    task: t3,
    gate: 'plan',
    plan: planArtifact.content,
    changes: null,
    patch: null,
    reviewer,
  });
  const reviewArtifact = repo.addArtifact({
    taskId: t3.id,
    runId: 'review_seed_plan',
    kind: 'verification',
    title: 'Review',
    content: renderReview(seededReview, { task: t3, gate: 'plan', at: Date.now() - 1000 * 60 * 35 }),
    meta: {
      gate: 'plan',
      verdict: seededReview.verdict,
      source: seededReview.source,
      reviewer: seededReview.reviewer,
      reviewerAgentId: reviewer.id,
      findings: seededReview.findings.length,
    },
  });
  repo.addMessage({
    scope: 'task',
    taskId: t3.id,
    role: 'system',
    kind: 'plan-chip',
    content: 'review.ready',
    meta: { artifactId: reviewArtifact.id, gate: 'plan', verdict: seededReview.verdict },
  });

  const t4 = repo.createTask({
    projectId: project.id,
    title: '给全站补上 SEO meta 与站点地图',
    spec: '为首页与文章页补充 description、og:title、og:description，并生成 sitemap.xml。',
    agentId: backend.id,
    origin: 'chief',
    createdBy: 'chief',
    tagIds: [tag('SEO')!].filter(Boolean),
  });
  repo.updateTask(t4.id, { phase: 'todo' });

  const t5 = repo.createTask({
    projectId: project.id,
    title: '把站点迁移到统一的构建脚本',
    spec: '引入一个最小的 Node 构建脚本：把 Markdown 渲染成 HTML、生成文章索引，并保留现有静态产物的路径。',
    agentId: backend.id,
    origin: 'chief',
    createdBy: 'chief',
    tagIds: [tag('重构')!].filter(Boolean),
  });
  repo.updateTask(t5.id, { phase: 'todo' });

  const t6 = repo.createTask({
    projectId: project.id,
    title: '修复移动端代码块横向溢出',
    spec: '文章页在窄屏上出现整页横向滚动，原因是代码块没有独立滚动容器。',
    agentId: frontend.id,
    origin: 'chief',
    createdBy: 'chief',
    tagIds: [tag('缺陷')!].filter(Boolean),
  });
  repo.updateTask(t6.id, { phase: 'failed', lastError: '上一次运行执行器超时（120s）：claude CLI 无响应，已保留 worktree 改动。' });

  const topic1 = repo.createTopic('把博客原型做起来');
  repo.updateTopic(topic1.id, {
    brief: {
      goal: '把静态博客原型补完整：首页、标签归档、订阅区块与 SEO。',
      progress: '首页骨架已完成；标签归档待验收；订阅区块计划待确认。',
      next: '确认订阅区块计划后开始构建，SEO 任务可以并行。',
      waiting: 2,
    },
  });
  repo.addMessage({
    scope: 'topic',
    topicId: topic1.id,
    role: 'user',
    kind: 'text',
    content: '我想把这个博客原型做完：首页、文章页、标签归档，顺便把 SEO 补上。别一次给我太多，先能看到东西。',
  });
  repo.addMessage({
    scope: 'topic',
    topicId: topic1.id,
    role: 'chief',
    kind: 'text',
    content:
      '好的，我拆成 4 个任务并行推进：\n\n1. **标签归档**（前端）— 已经在等验收\n2. **订阅区块**（前端）— 计划已就绪，等你确认\n3. **SEO meta 与 sitemap**（后端）— 在待办里\n4. **构建脚本迁移**（后端）— 在待办里\n\n先处理两个闸门：标签归档看 diff，订阅区块看计划。',
  });
  repo.addMessage({
    scope: 'topic',
    topicId: topic1.id,
    role: 'system',
    kind: 'notice',
    content: 'chief.digest',
    meta: { waiting: 2 },
  });
  const topic2 = repo.createTopic('下个迭代：评论与搜索');
  repo.addMessage({
    scope: 'topic',
    topicId: topic2.id,
    role: 'user',
    kind: 'text',
    content: '等下个迭代再加评论和站内搜索，先把现在这一版收尾。',
  });

  // Keep the conversation that actually carries the seeded work at the top.
  repo.updateTopic(topic1.id, { pinned: true });

  repo.addNotification({ kind: 'gate', title: '为文章页加上标签归档', body: 'gate.changes', taskId: t2.id });
  repo.addNotification({ kind: 'gate', title: '给首页加一个订阅区块', body: 'gate.plan', taskId: t3.id });
  repo.addNotification({ kind: 'failed', title: '修复移动端代码块横向溢出', body: 'run.failed', taskId: t6.id });

  repo.setMeta('demo', new Date().toISOString());
  void reviewer;
  return true;
}

async function ensureDemoRepo(host: Host, repoPath: string): Promise<void> {
  await host.mkdirp(repoPath);
  const files: [string, string][] = [
    ['index.html', INDEX_HTML],
    ['styles.css', STYLES_CSS],
    ['README.md', README],
    ['posts/hello.md', POST_HELLO],
    ['posts/building-in-public.md', POST_PUBLIC],
  ];
  for (const [relative, content] of files) {
    const target = host.join(repoPath, relative);
    const exists = await host.exists(target);
    if (!exists) {
      const parent = target.slice(0, Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\')));
      if (parent) await host.mkdirp(parent);
      await host.writeFile(target, content);
    }
  }
  // A nested path inside another repository must never be treated as the
  // demo repo: require an actual .git directory at this exact path.
  const hasOwnGit = await host.exists(host.join(repoPath, '.git'));
  if (hasOwnGit && (await isRepo(host, repoPath))) return;
  await host.exec(['git', 'init', '-b', 'main'], { cwd: repoPath });
  await host.exec(['git', 'add', '-A'], { cwd: repoPath });
  const commit = await host.exec(
    ['git', '-c', 'user.name=Yifuyun Workspace', '-c', 'user.email=seed@yifuyun.local', 'commit', '-m', 'chore: seed the blog prototype', '--no-verify'],
    { cwd: repoPath },
  );
  if (commit.code !== 0) throw new Error(`初始化示例仓库失败: ${commit.stderr || commit.stdout}`);
}

async function seedReviewTask(options: {
  repo: Repo;
  host: Host;
  project: { id: string; slug: string; repoPath: string };
  task: { id: string; seq: number; title: string };
  machineWorkRoot: string;
  baseBranch: string;
}): Promise<void> {
  const { repo, host, project, task, machineWorkRoot, baseBranch } = options;
  const branch = `yfw/${task.seq}-tag-archive`;
  const worktree = host.join(machineWorkRoot, project.slug, `task-${task.seq}`);
  const base = await currentSha(host, project.repoPath, baseBranch);
  await addWorktree(host, project.repoPath, worktree, branch, baseBranch);
  await host.mkdirp(host.join(worktree, 'posts'));
  await host.writeFile(
    host.join(worktree, 'posts', 'tag-archive.md'),
    '# 标签归档\n\n按标签浏览所有文章。\n\n## 前端\n\n- [你好，世界](../posts/hello.md)\n- [公开构建的第一周](../posts/building-in-public.md)\n',
  );
  const styles = await host.readFile(host.join(worktree, 'styles.css')).then((buffer) => buffer.toString('utf8')).catch(() => '');
  await host.writeFile(
    host.join(worktree, 'styles.css'),
    `${styles.replace(/\s*$/, '')}

.tag-cloud {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 24px 0;
}

.tag-cloud a {
  padding: 4px 10px;
  border: 1px solid var(--rule);
  border-radius: 999px;
  color: var(--muted);
  text-decoration: none;
  font-size: 13px;
}
`,
  );
  const head = await commitAll(host, worktree, `feat: tag archive (#${task.seq})`);
  const headSha = head ?? base;
  const meta: ChangesMeta = await diffMeta(host, project.repoPath, base, headSha);
  const run = repo.createRun({
    taskId: task.id,
    kind: 'build',
    executor: 'mock',
    runtime: 'mock',
    model: null,
    machineId: 'local',
    branch,
    worktree,
  });
  repo.updateRun(run.id, { status: 'done', endedAt: Date.now() - 1000 * 60 * 25, baseSha: base, headSha, usage: { tokens: 3200, steps: 5 } });
  const artifact = repo.addArtifact({ taskId: task.id, runId: run.id, kind: 'changes', title: 'Changes', content: '', meta });
  repo.updateTask(task.id, { phase: 'review', gate: 'changes', gateSince: Date.now() - 1000 * 60 * 25 });
  repo.addMessage({ scope: 'task', taskId: task.id, role: 'user', kind: 'text', content: '给文章加标签归档，首页上能点进去，移动端别横滚。' });
  repo.addMessage({
    scope: 'task',
    taskId: task.id,
    role: 'agent',
    kind: 'text',
    content: '标签归档已经落地：新增 `posts/tag-archive.md`，并在 `styles.css` 里加了标签云样式。请看 Changes 面板里的两个文件。',
  });
  repo.addMessage({
    scope: 'task',
    taskId: task.id,
    role: 'system',
    kind: 'plan-chip',
    content: 'changes.ready',
    meta: {
      artifactId: artifact.id,
      runId: run.id,
      version: 1,
      files: meta.files.length,
      additions: meta.additions,
      deletions: meta.deletions,
    },
  });
}
