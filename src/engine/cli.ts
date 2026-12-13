import { truncate } from '../shared/utils';
import { buildRuntimeArgv, presetById, runtimeName, type RuntimePreset } from '../shared/runtimes';
import type { EngineResult, RunContext, Runner } from './types';
import { EngineError } from './types';

/**
 * Drives any supported coding CLI inside the task worktree. Command lines come
 * from the shared runtime presets, so adding a CLI is a data change.
 */
export class CliRunner implements Runner {
  readonly id: string;
  private readonly preset: RuntimePreset;

  constructor(runtime: string, presetOverride?: RuntimePreset | null) {
    const preset = presetOverride ?? presetById(runtime);
    if (!preset) throw new EngineError(`未知的 CLI 执行器：${runtime}`);
    this.preset = preset;
    this.id = runtime;
  }

  async run(context: RunContext): Promise<EngineResult> {
    const preset = this.preset;
    const prompt = buildPrompt(context);
    const model = context.route.model ?? context.agent?.model ?? null;
    const argv = buildRuntimeArgv(preset, prompt, model);
    context.emit('thinking', { text: `在 ${context.machine.name} 上启动 ${runtimeName(preset.id)}…` });

    const handle = await context.host.spawn(argv, { cwd: context.worktree });
    if (preset.promptMode === 'stdin') {
      // Prompts go through stdin: they are long, multilingual and would be
      // mangled by Windows command-line quoting.
      handle.write(prompt);
      handle.end();
    }

    let buffer = '';
    let stdoutAll = '';
    let assistantText = '';
    let finalText = '';
    let tokens = 0;
    let steps = 0;
    const errors: string[] = [];
    const isJsonLines = preset.parser === 'claude-json' || preset.parser === 'codex-json';

    handle.onData(({ stream, chunk }) => {
      if (stream === 'stderr') {
        const clean = stripAnsi(chunk).trim();
        if (clean) errors.push(clean);
        return;
      }
      if (!isJsonLines) {
        stdoutAll += chunk;
        return;
      }
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
        if (!line) continue;
        const parsed = parseLine(preset, line, context, (text) => {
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
      const parsed = parseLine(preset, buffer.trim(), context, (text) => {
        assistantText += text;
        context.emit('text', { text });
      }, () => undefined, () => undefined);
      if (parsed.finalText) finalText = parsed.finalText;
    }

    if (!isJsonLines) {
      const text = extractFinalText(preset, stdoutAll);
      if (text) {
        assistantText += text;
        context.emit('text', { text: truncate(text, 2000) });
      }
    }

    if (context.signal.aborted) {
      throw new EngineError('已停止运行');
    }
    if (exit.code !== 0) {
      const detail = errors.slice(-8).join('\n') || `退出码 ${exit.code}`;
      throw new EngineError(`${preset.name} 退出异常`, detail);
    }

    const text = (finalText || assistantText || extractFinalText(preset, stdoutAll)).trim();
    if (context.mode === 'plan') {
      if (!text) throw new EngineError(`${preset.name} 没有返回计划内容`);
      return { plan: text, summary: '规划完成', tokens, steps: Math.max(steps, 1) };
    }
    return { plan: null, summary: text ? truncate(text, 400) : '构建完成', tokens, steps: Math.max(steps, 1) };
  }
}

/** Pulls the assistant text out of a non-streaming CLI payload. */
function extractFinalText(preset: RuntimePreset, stdout: string): string {
  const cleaned = stripAnsi(stdout).trim();
  if (!cleaned) return '';
  if (preset.parser === 'gemini-json') {
    try {
      const payload = JSON.parse(cleaned) as { response?: string; text?: string; message?: string };
      return payload.response ?? payload.text ?? payload.message ?? cleaned;
    } catch {
      const matches = cleaned.match(/\{[\s\S]*\}/);
      if (matches) {
        try {
          const payload = JSON.parse(matches[0]) as { response?: string; text?: string };
          return payload.response ?? payload.text ?? cleaned;
        } catch {
          return cleaned;
        }
      }
    }
  }
  return cleaned;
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
${context.memory ? `长期记忆：\n${context.memory}\n` : ''}
${context.skills ? `团队技能：\n${context.skills}\n` : ''}
${context.knowledge ? `知识库：\n${context.knowledge}\n` : ''}
${feedback ? `用户的最新反馈（必须优先处理）：\n${feedback}\n` : ''}
请直接在当前 worktree 内完成实现：
- 只做完成该需求所必需的改动，保持项目既有风格；
- 完成后用一两句话说明改了什么；
- 不要提交 git，不要切换分支。`;
}

function parseLine(
  preset: RuntimePreset,
  line: string,
  context: RunContext,
  onText: (text: string) => void,
  onTokens: (count: number) => void,
  onStep: () => void,
): { finalText?: string; usage?: number } {
  try {
    const event = JSON.parse(line) as Record<string, unknown>;
    if (preset.parser === 'claude-json') {
      return handleClaudeEvent(event, context, onText, onTokens, onStep);
    }
    if (preset.parser === 'codex-json') {
      return handleCodexEvent(event, context, onText, onTokens, onStep);
    }
    return {};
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
        const text =
          typeof item.content === 'string'
            ? item.content
            : Array.isArray(item.content)
              ? item.content.map((part) => (part as { text?: string }).text ?? '').join(' ')
              : '';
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
