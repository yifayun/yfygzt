import type { Agent, Project, Task } from '../shared/types';
import { slugify, truncate } from '../shared/utils';
import type { Repo } from '../db/repo';
import type { Orchestrator } from './orchestrator';

export interface ChiefOutcome {
  reply: string;
  created: Task[];
  action?: 'confirm' | 'start' | 'done';
}

const ROLE_HINTS: { agent: RegExp; keywords: RegExp }[] = [
  { agent: /前端|界面|ui|page/i, keywords: /首页|页面|样式|ui|交互|组件|前端|视觉|css|html/i },
  { agent: /后端|服务|接口|api/i, keywords: /接口|数据库|api|脚本|构建|部署|后端|服务|数据/i },
  { agent: /测试|评审|review/i, keywords: /测试|验收|评审|回归|覆盖率/i },
];

/**
 * The scripted Chief. It keeps the orchestration conversation useful without
 * any model provider: it splits a stated goal into tasks, assigns the closest
 * agent and understands a few imperative commands.
 */
export async function runChief(options: {
  repo: Repo;
  orchestrator: Orchestrator;
  project: Project | null;
  agents: Agent[];
  text: string;
  taskIndex: Task[];
}): Promise<ChiefOutcome> {
  const { repo, orchestrator, agents, text, taskIndex } = options;
  const project = options.project ?? repo.listProjects()[0] ?? null;
  if (!project) {
    return { reply: '还没有项目。先在左侧「新建 → 新建项目」里绑定一个仓库，我就能开始拆任务了。', created: [] };
  }

  const command = parseCommand(text);
  if (command) {
    const task = taskIndex.find((item) => item.seq === command.seq && item.projectId === project.id);
    if (!task) {
      return { reply: `没有找到 #${command.seq}，确认一下任务编号？`, created: [] };
    }
    if (command.action === 'confirm') {
      if (task.phase !== 'confirm') return { reply: `#${task.seq} 现在不在「待确认计划」阶段（当前：${task.phase}）。`, created: [] };
      await orchestrator.confirm(task.id);
      return { reply: `已确认 #${task.seq}「${task.title}」的计划，开始构建。`, created: [], action: 'confirm' };
    }
    if (command.action === 'start') {
      await orchestrator.start(task.id, { mode: 'plan' });
      return { reply: `已把 #${task.seq}「${task.title}」送去规划，稍后在闸门等你。`, created: [], action: 'start' };
    }
    if (command.action === 'done') {
      await orchestrator.complete(task.id, { merge: true });
      return { reply: `已按合并处理 #${task.seq}「${task.title}」。`, created: [], action: 'done' };
    }
  }

  const items = extractItems(text).slice(0, 4);
  if (!items.length) {
    return { reply: '给我一个目标就行，比如「把博客的订阅、搜索和评论做完，先出原型」。', created: [] };
  }

  const created: Task[] = [];
  for (const item of items) {
    const agent = pickAgent(agents, item);
    const task = repo.createTask({
      projectId: project.id,
      title: truncate(item.replace(/^[-*\d.、)\s]+/, ''), 48),
      spec: buildSpec(item, text),
      agentId: agent?.id ?? null,
      createdBy: 'chief',
      origin: 'chief',
      tagIds: [],
    });
    created.push(task);
  }

  const list = created.map((task, index) => `${index + 1}. **${task.title}**（#${task.seq}）— ${agentName(agents, task.agentId)}`).join('\n');
  const reply = `好，我拆成 ${created.length} 个任务放进待办：\n\n${list}\n\n要我现在就开跑就回「启动 #${created[0]?.seq ?? ''}」，或者直接从看板拖到「进行中」。`;
  return { reply, created };
}

function agentName(agents: Agent[], id: string | null): string {
  return agents.find((agent) => agent.id === id)?.name ?? '未指派';
}

function parseCommand(text: string): { action: 'confirm' | 'start' | 'done'; seq: number } | null {
  const patterns: { action: 'confirm' | 'start' | 'done'; source: RegExp }[] = [
    { action: 'confirm', source: /(确认|批准|confirm)\s*#?(\d+)/i },
    { action: 'start', source: /(启动|开始|开跑|start|run)\s*#?(\d+)/i },
    { action: 'done', source: /(完成|合并|done|merge)\s*#?(\d+)/i },
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern.source);
    if (match) return { action: pattern.action, seq: Number(match[2]) };
  }
  return null;
}

function extractItems(text: string): string[] {
  const bulletLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^([-*]|\d+[.)、])\s+/.test(line))
    .map((line) => line.replace(/^([-*]|\d+[.)、])\s+/, '').trim())
    .filter((line) => line.length >= 4);
  if (bulletLines.length >= 2) return bulletLines;

  const sentences = text
    .replace(/\s+/g, ' ')
    .split(/(?<=[。！？!?；;])\s*/)
    .map((sentence) => sentence.trim().replace(/[。！？!?；;]$/, ''))
    .filter((sentence) => sentence.length >= 6);
  if (sentences.length >= 2) return sentences;
  return text.trim().length >= 6 ? [text.trim()] : [];
}

function buildSpec(item: string, wholeText: string): string {
  const quoted = truncate(wholeText.replace(/\s+/g, ' '), 240);
  return `## 原始诉求

> ${quoted}

## 本次任务

${item}

## 约束

- 保持项目现有结构与构建方式，不引入不必要的新依赖；
- 先小步交付，可读、可回滚。

## 验收

- [ ] 需求描述的能力可用
- [ ] 既有页面与构建不受影响
- [ ] 变更可在 Changes 面板逐文件复核

（Chief 依据你的原话拆分，执行细节由 Agent 在计划中补充。）`;
}

function pickAgent(agents: Agent[], item: string): Agent | null {
  const candidates = agents.filter((agent) => agent.name !== '总管');
  for (const hint of ROLE_HINTS) {
    if (hint.agent.test(item) || hint.keywords.test(item)) {
      const match = candidates.find((agent) => hint.agent.test(agent.name) || hint.agent.test(agent.role));
      if (match) return match;
    }
  }
  return candidates[0] ?? null;
}

export function summarizeTask(task: Task): string {
  return `#${task.seq} ${slugify(task.title)}`;
}
