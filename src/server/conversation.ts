import type { Message, Task, Topic } from '../shared/types';
import type { Repo } from '../db/repo';
import type { ApiProvider } from '../engine';
import type { HostRegistry } from './hosts';
import { orderRuntimes } from '../shared/runtimes';

function stamp(value: number): string {
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

function roleName(role: Message['role']): string {
  return role === 'user' ? '你' : role === 'chief' ? '总管' : role === 'agent' ? 'Agent' : '系统';
}

function messageLine(message: Message): string {
  const meta = message.meta ? ` ${JSON.stringify(message.meta)}` : '';
  return `**${roleName(message.role)}** · ${stamp(message.createdAt)}\n\n${message.content}${meta}\n`;
}

/** Markdown export of one topic: conversation, tasks and the latest plans. */
export function topicMarkdown(repo: Repo, topic: Topic): string {
  const messages = repo.listMessages({ topicId: topic.id, includeHidden: true });
  const taskIds = new Set(messages.map((message) => String((message.meta as { taskId?: string } | null)?.taskId ?? '')).filter(Boolean));
  const tasks = repo.listTasks({}).filter((task) => taskIds.has(task.id));
  const lines: string[] = [`# ${topic.title}`, '', `- 导出时间：${stamp(Date.now())}`, `- 消息数：${messages.length}`, `- 任务数：${tasks.length}`, ''];
  lines.push('## 对话', '');
  for (const message of messages) {
    if (message.kind === 'digest') continue;
    lines.push(messageLine(message));
  }
  if (!messages.length) lines.push('（暂无消息）', '');
  if (tasks.length) {
    lines.push('## 相关任务', '');
    for (const task of tasks) {
      lines.push(`### #${task.seq} ${task.title}`, '', `- 阶段：${task.phase}`, `- 执行器：${task.route?.runtime ?? '—'}`, '');
      const plan = repo.latestArtifact(task.id, 'plan');
      if (plan) lines.push('#### 计划', '', plan.content, '');
      const changes = repo.latestArtifact(task.id, 'changes');
      if (changes) {
        const files = (changes.meta as { files?: { path: string }[] } | null)?.files ?? [];
        lines.push('#### 变更文件', '', ...files.map((file) => `- ${file.path}`), '');
      }
    }
  }
  return lines.join('\n');
}

/** Markdown export of one task: conversation, plan, diff and review. */
export function taskMarkdown(repo: Repo, task: Task): string {
  const project = repo.getProject(task.projectId);
  const agent = task.agentId ? repo.getAgent(task.agentId) : null;
  const messages = repo.listMessages({ taskId: task.id, includeHidden: true });
  const lines = [
    `# #${task.seq} ${task.title}`,
    '',
    `- 项目：${project?.name ?? task.projectId}`,
    `- 阶段：${task.phase}`,
    `- Agent：${agent?.name ?? '—'}`,
    `- 执行器：${task.route?.runtime ?? '—'}`,
    `- 创建时间：${stamp(task.createdAt)}`,
    '',
    '## 需求',
    '',
    task.spec || '（无详细描述）',
    '',
    '## 对话',
    '',
  ];
  for (const message of messages) {
    if (message.kind === 'digest') continue;
    lines.push(messageLine(message));
  }
  const plan = repo.latestArtifact(task.id, 'plan');
  if (plan) lines.push('## 计划', '', plan.content, '');
  const changes = repo.latestArtifact(task.id, 'changes');
  if (changes) {
    const meta = changes.meta as { files?: { path: string; additions?: number; deletions?: number }[]; patch?: string } | null;
    lines.push('## 变更', '');
    for (const file of meta?.files ?? []) lines.push(`- ${file.path} (+${file.additions ?? 0} -${file.deletions ?? 0})`);
    lines.push('', '```diff', (meta?.patch ?? changes.content).slice(0, 20_000), '```', '');
  }
  const review = repo.latestArtifact(task.id, 'verification');
  if (review) lines.push('## 复审', '', review.content, '');
  return lines.join('\n');
}

export function topicJson(repo: Repo, topic: Topic) {
  return {
    topic,
    messages: repo.listMessages({ topicId: topic.id, includeHidden: true }),
    tasks: repo.listTasks({}).filter((task) =>
      repo.listMessages({ topicId: topic.id, includeHidden: true }).some((message) => (message.meta as { taskId?: string } | null)?.taskId === task.id),
    ),
  };
}

export function taskJson(repo: Repo, task: Task) {
  return {
    task,
    messages: repo.listMessages({ taskId: task.id, includeHidden: true }),
    artifacts: (['plan', 'changes', 'verification', 'conflict'] as const).map((kind) => repo.latestArtifact(task.id, kind)).filter(Boolean),
  };
}

function ruleSummary(messages: Message[]): string {
  const users = messages.filter((message) => message.role === 'user').slice(-8);
  const chief = messages.filter((message) => message.role === 'chief').slice(-3);
  const lines = [`## 对话摘要（已折叠 ${messages.length} 条较早消息）`, ''];
  if (users.length) {
    lines.push('**你提出的要点**', '');
    for (const message of users) lines.push(`- ${message.content.replace(/\s+/g, ' ').slice(0, 160)}`);
    lines.push('');
  }
  if (chief.length) {
    lines.push('**总管的结论**', '');
    for (const message of chief) lines.push(`- ${message.content.replace(/\s+/g, ' ').slice(0, 200)}`);
    lines.push('');
  }
  return lines.join('\n').trim();
}

export async function llmSummary(provider: ApiProvider, messages: Message[]): Promise<string> {
  const transcript = messages
    .filter((message) => message.kind !== 'digest')
    .map((message) => `${roleName(message.role)}：${message.content.slice(0, 600)}`)
    .join('\n')
    .slice(-8000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
      signal: controller.signal,
      body: JSON.stringify({
        model: provider.model,
        temperature: 0.2,
        max_tokens: 400,
        messages: [
          {
            role: 'system',
            content: '把下面的对话压缩成不超过 250 字的中文摘要，保留：用户目标、已定约束、已达成的结论、未完成的待办。不要编造。',
          },
          { role: 'user', content: transcript },
        ],
      }),
    });
    if (!response.ok) throw new Error(`summary ${response.status}`);
    const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const content = payload.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error('empty summary');
    return `## 对话摘要（模型压缩）\n\n${content}`;
  } finally {
    clearTimeout(timer);
  }
}

export type Summarizer = (messages: Message[]) => Promise<{ content: string; source: string } | null>;

/**
 * Summarises through a locally verified CLI agent (Claude Code / Codex), the
 * same way those CLIs compact their own context: prompt goes in, summary out.
 */
export async function cliSummarize(repo: Repo, hosts: HostRegistry, messages: Message[]): Promise<{ content: string; source: string } | null> {
  const machine = repo.listMachines().find((item) => item.kind === 'local');
  if (!machine) return null;
  const verified = orderRuntimes(machine.capabilities.verifiedRuntimes ?? []).filter(
    (id) => id === 'cli:claude' || id === 'cli:codex',
  );
  const runtime = verified[0];
  if (!runtime) return null;

  const prompt = [
    '你是对话压缩器。把下面的工作台对话压缩成不超过 250 字的中文摘要。',
    '保留：用户目标、已确定的约束、已达成的结论、未完成的待办。不要编造，不要输出 JSON。',
    '',
    messages
      .filter((message) => message.kind !== 'digest')
      .map((message) => `${roleName(message.role)}：${message.content.slice(0, 800)}`)
      .join('\n')
      .slice(-8000),
  ].join('\n');

  const argv =
    runtime === 'cli:claude'
      ? ['claude', '-p', '--output-format', 'text']
      : ['codex', 'exec', '--skip-git-repo-check'];
  const host = await hosts.get(machine.id);
  const handle = await host.spawn(argv, { cwd: machine.workRoot });
  let stdout = '';
  let stderr = '';
  handle.onData(({ stream, chunk }) => {
    if (stream === 'stdout') stdout += chunk;
    else stderr += chunk;
  });
  handle.write(prompt);
  handle.end();

  const timeout = new Promise<{ code: number }>((resolve) => {
    setTimeout(() => {
      void handle.kill();
      resolve({ code: -1 });
    }, 90_000);
  });
  const exit = await Promise.race([handle.wait(), timeout]);
  if (exit.code !== 0) return null;

  const cleaned = stdout.replace(/\u001b\[[0-9;]*m/g, '').trim();
  if (!cleaned) return null;
  const text = runtime === 'cli:codex' ? cleaned.slice(-2000) : cleaned;
  const label = runtime === 'cli:claude' ? 'Claude Code' : 'Codex';
  return { content: `## 对话摘要（${label} 压缩）\n\n${text}`, source: runtime };
}

/**
 * Compacts a topic: hides older messages and leaves one digest message.
 * Recent messages stay untouched so the user keeps the live context.
 */
export async function compactTopic(
  repo: Repo,
  topicId: string,
  summarize: Summarizer | null,
  keep = 12,
): Promise<{ compacted: boolean; hidden: number; kept: number; source: string }> {
  const all = repo.listMessages({ topicId, limit: 1000 });
  if (all.length <= keep + 2) return { compacted: false, hidden: 0, kept: all.length, source: 'rules' };
  const older = all.slice(0, Math.max(0, all.length - keep));
  let summary: { content: string; source: string } | null = null;
  if (summarize) {
    try {
      summary = await summarize(older);
    } catch {
      summary = null;
    }
  }
  const content = summary?.content ?? ruleSummary(older);
  const source = summary?.source ?? 'rules';
  repo.hideTopicMessages(topicId, older.map((message) => message.id));
  repo.addMessage({
    scope: 'topic',
    topicId,
    role: 'system',
    kind: 'digest',
    content,
    meta: { hidden: older.length, source },
  });
  return { compacted: true, hidden: older.length, kept: all.length - older.length, source };
}
