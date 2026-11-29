import { truncate } from '../shared/utils';
import type { EngineResult, RunContext, Runner } from './types';
import { EngineError } from './types';

interface CliConfig {
  binary: 'claude' | 'codex';
  buildArgs: string[];
}

const CLI_CONFIGS: Record<'cli:claude' | 'cli:codex', CliConfig> = {
  'cli:claude': {
    binary: 'claude',
    buildArgs: ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits'],
  },
  'cli:codex': {
    binary: 'codex',
    buildArgs: ['exec', '--json', '--skip-git-repo-check', '-s', 'workspace-write'],
  },
};

/** Drives a real coding CLI (Claude Code / Codex) inside the task worktree. */
export class CliRunner implements Runner {
  readonly id: string;

  constructor(private readonly runtime: 'cli:claude' | 'cli:codex') {
    this.id = runtime;
  }

  async run(context: RunContext): Promise<EngineResult> {
    const config = CLI_CONFIGS[this.runtime];
    const prompt = buildPrompt(context);
    const model = context.route.model ?? context.agent?.model ?? null;
    const argv =
      this.runtime === 'cli:claude'
        ? ['claude', '-p', ...(model ? ['--model', model] : []), ...config.buildArgs.slice(1)]
        : ['codex', 'exec', ...(model ? ['-m', model] : []), ...config.buildArgs.slice(1)];
    context.emit('thinking', { text: `在 ${context.machine.name} 上启动 ${config.binary}…` });

    const handle = await context.host.spawn(argv, { cwd: context.worktree });
    // Prompts go through stdin: they are long, multilingual and would be
    // mangled by Windows command-line quoting.
    handle.write(prompt);
    handle.end();
    let buffer = '';
    let assistantText = '';
    let finalText = '';
    let tokens = 0;
    let steps = 0;
    const errors: string[] = [];

    handle.onData(({ stream, chunk }) => {
      if (stream === 'stderr') {
        const clean = stripAnsi(chunk).trim();
        if (clean) errors.push(clean);
        return;
      }
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
        if (!line) continue;
        const parsed = parseLine(line, context, (text) => {
          assistantText += text;
          context.emit('text', { text });
        }, (delta) => {
          if (typeof delta === 'number' && Number.isFinite(delta)) tokens += delta;
        }, () => {
          steps += 1;
        });
        if (parsed.finalText) finalText = parsed.finalText;
        if (parsed.usage) tokens = Math.max(tokens, parsed.usage);
      }
    });

    const onAbort = () => {
      void handle.kill();
    };
    context.signal.addEventListener('abort', onAbort, { once: true });
    const exit = await handle.wait();
    context.signal.removeEventListener('abort', onAbort);

    if (buffer.trim()) {
      const parsed = parseLine(buffer.trim(), context, (text) => {
        assistantText += text;
        context.emit('text', { text });
      }, () => undefined, () => undefined);
      if (parsed.finalText) finalText = parsed.finalText;
    }

    if (context.signal.aborted) {
      throw new EngineError('已停止运行');
    }
    if (exit.code !== 0) {
      const detail = errors.slice(-6).join('\n') || `退出码 ${exit.code}`;
      throw new EngineError(`${config.binary} 退出异常`, detail);
    }

    const text = (finalText || assistantText).trim();
    if (context.mode === 'plan') {
      if (!text) throw new EngineError('CLI 没有返回计划内容');
      return { plan: text, summary: '规划完成', tokens, steps: Math.max(steps, 1) };
    }
    return { plan: null, summary: text ? truncate(text, 400) : '构建完成', tokens, steps: Math.max(steps, 1) };
  }
}

function buildPrompt(context: RunContext): string {
  const { task, project, mode, planText, feedback, agent } = context;
  const role = agent?.role ? `你的角色：${agent.role}\n` : '';
  const header = `${role}你在「易付云工作台」中执行一个任务的${mode === 'plan' ? '规划' : '构建'}阶段。

项目：${project.name}
基线分支：${project.baseBranch}
当前工作目录就是一个为该任务创建的隔离 git worktree。

任务 #${task.seq}：${task.title}

需求描述：
${task.spec || '（无详细描述）'}
`;
  if (mode === 'plan') {
    return `${header}
请：
1. 阅读仓库中与需求相关的文件；
2. 输出一份可执行的实施计划（Markdown），包含目标、现状、方案步骤、涉及文件、风险与验收标准；
3. 不要修改任何文件（你只做规划）。

直接把计划作为你的最终回复输出。`;
  }
  return `${header}
${planText ? `已确认的计划：\n${planText}\n` : ''}
${feedback ? `用户的最新反馈（必须优先处理）：\n${feedback}\n` : ''}
请直接在当前 worktree 内完成实现：
- 只做完成该需求所必需的改动，保持项目既有风格；
- 完成后用一两句话说明改了什么；
- 不要提交 git，不要切换分支。`;
}

function parseLine(
  line: string,
  context: RunContext,
  onText: (text: string) => void,
  onTokens: (count: number) => void,
  onStep: () => void,
): { finalText?: string; usage?: number } {
  try {
    const event = JSON.parse(line) as Record<string, unknown>;
    return handleClaudeEvent(event, context, onText, onTokens, onStep) ?? handleCodexEvent(event, context, onText, onTokens, onStep);
  } catch {
    const plain = stripAnsi(line).trim();
    if (plain && !plain.startsWith('{')) context.emit('log', { text: plain });
    return {};
  }
}

function handleClaudeEvent(
  event: Record<string, unknown>,
  context: RunContext,
  onText: (text: string) => void,
  onTokens: (count: number) => void,
  onStep: () => void,
): { finalText?: string; usage?: number } {
  const type = String(event.type ?? '');
  if (type === 'assistant') {
    const message = event.message as { content?: unknown[] } | undefined;
    for (const block of message?.content ?? []) {
      const item = block as Record<string, unknown>;
      if (item.type === 'text' && typeof item.text === 'string') onText(item.text);
      if (item.type === 'tool_use') {
        onStep();
        context.emit('tool', { tool: String(item.name ?? 'tool'), detail: summarizeInput(item.input), status: 'ok' });
      }
    }
    return {};
  }
  if (type === 'user') {
    const message = event.message as { content?: unknown[] } | undefined;
    for (const block of message?.content ?? []) {
      const item = block as Record<string, unknown>;
      if (item.type === 'tool_result') {
        const text = typeof item.content === 'string' ? item.content : Array.isArray(item.content) ? item.content.map((part) => (part as { text?: string }).text ?? '').join(' ') : '';
        if (text) context.emit('log', { text: truncate(text, 300) });
      }
    }
    return {};
  }
  if (type === 'result') {
    const usage = event.usage as { input_tokens?: number; output_tokens?: number } | undefined;
    const total = (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0);
    if (total) onTokens(total);
    if (typeof event.result === 'string') return { finalText: event.result, usage: total || undefined };
    return { usage: total || undefined };
  }
  return {};
}

function handleCodexEvent(
  event: Record<string, unknown>,
  context: RunContext,
  onText: (text: string) => void,
  onTokens: (count: number) => void,
  onStep: () => void,
): { finalText?: string; usage?: number } {
  const type = String(event.type ?? '');
  const item = event.item as Record<string, unknown> | undefined;
  if (item) {
    if (item.type === 'agent_message' && typeof item.text === 'string') onText(item.text);
    if (item.type === 'command_execution') {
      onStep();
      context.emit('tool', { tool: 'shell', detail: truncate(String(item.command ?? ''), 200), status: 'ok' });
    }
    if (item.type === 'file_change') {
      onStep();
      context.emit('tool', { tool: 'edit_files', detail: truncate(JSON.stringify(item.changes ?? ''), 200), status: 'ok' });
    }
  }
  if (type === 'turn.completed') {
    const usage = event.usage as { input_tokens?: number; output_tokens?: number } | undefined;
    const total = (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0);
    if (total) onTokens(total);
    return { usage: total || undefined };
  }
  return {};
}

function summarizeInput(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const record = input as Record<string, unknown>;
  const candidate = record.file_path ?? record.path ?? record.command ?? record.pattern ?? record.query;
  if (typeof candidate === 'string') return truncate(candidate, 200);
  return truncate(JSON.stringify(record), 200);
}

function stripAnsi(value: string): string {
  return value.replace(/\u001b\[[0-9;]*m/g, '');
}
