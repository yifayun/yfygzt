import { truncate } from '../shared/utils';
import { listFiles, git } from '../host/git';
import type { Host } from '../host/types';
import type { EngineResult, RunContext, Runner, Toolbox } from './types';
import { EngineError } from './types';

export interface ApiProvider {
  baseUrl: string;
  model: string;
  apiKey: string;
}

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

const MAX_STEPS = 14;

/**
 * Runs an agent loop against any OpenAI-compatible chat completions endpoint,
 * with file and git tools scoped to the task worktree.
 */
export class ApiRunner implements Runner {
  readonly id = 'api:openai';

  constructor(
    private readonly provider: ApiProvider,
    private readonly toolbox: Toolbox | null = null,
  ) {}

  async run(context: RunContext): Promise<EngineResult> {
    const tools = buildTools(context.mode, Boolean(context.agent?.permissions.remoteShell), this.toolbox);
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt(context) },
      { role: 'user', content: userPrompt(context) },
    ];

    let tokens = 0;
    let steps = 0;
    let finalText = '';
    let plan: string | null = null;

    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (context.signal.aborted) throw new EngineError('已停止运行');
      context.emit('thinking', { text: step === 0 ? '正在分析任务与仓库…' : '正在继续处理…' });
      const response = await this.chat(messages, toolsFrozen(context.mode, Boolean(context.agent?.permissions.remoteShell), this.toolbox));
      tokens += response.usage;
      const message = response.message;
      const text = typeof message.content === 'string' ? message.content : '';
      if (text.trim()) {
        finalText = text.trim();
        context.emit('text', { text: finalText });
      }
      if (context.mode === 'plan' && !message.tool_calls?.length) {
        plan = finalText;
        break;
      }
      if (!message.tool_calls?.length) {
        break;
      }
      messages.push({ role: 'assistant', content: message.content ?? '', tool_calls: message.tool_calls });
      for (const call of message.tool_calls) {
        steps += 1;
        const result = await executeTool(context, call, this.toolbox);
        context.emit('tool', { tool: call.function.name, detail: result.detail, status: result.ok ? 'ok' : 'error' });
        messages.push({ role: 'tool', tool_call_id: call.id, content: truncate(result.output, 6000) });
      }
    }

    if (context.mode === 'plan') {
      if (!plan) throw new EngineError('模型没有返回计划');
      return { plan, summary: '规划完成', tokens, steps };
    }
    return { plan: null, summary: finalText ? truncate(finalText, 400) : '构建完成', tokens, steps };
  }

  private async chat(
    messages: ChatMessage[],
    tools: unknown[],
  ): Promise<{ message: { content: string | null; tool_calls?: ToolCall[] }; usage: number }> {
    const url = `${this.provider.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 180_000);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.provider.apiKey}`,
        },
        body: JSON.stringify({
          model: this.provider.model,
          messages,
          tools: tools.length ? tools : undefined,
          tool_choice: tools.length ? 'auto' : undefined,
          temperature: 0.2,
          max_tokens: 4096,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new EngineError(`模型接口返回 ${response.status}`, truncate(body, 600));
      }
      const payload = (await response.json()) as {
        choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
        usage?: { total_tokens?: number };
      };
      const message = payload.choices?.[0]?.message;
      if (!message) throw new EngineError('模型返回为空');
      return {
        message: { content: message.content ?? '', tool_calls: message.tool_calls },
        usage: payload.usage?.total_tokens ?? 0,
      };
    } catch (error) {
      if (error instanceof EngineError) throw error;
      if ((error as Error).name === 'AbortError') throw new EngineError('模型请求超时');
      throw new EngineError('模型请求失败', String(error));
    } finally {
      clearTimeout(timer);
    }
  }
}

function toolsFrozen(mode: 'plan' | 'build', allowShell: boolean, toolbox: Toolbox | null): unknown[] {
  return buildTools(mode, allowShell, toolbox);
}

function buildTools(mode: 'plan' | 'build', allowShell: boolean, toolbox: Toolbox | null = null): unknown[] {
  const tools: unknown[] = [
    {
      type: 'function',
      function: {
        name: 'list_files',
        description: 'List tracked files in the repository (git ls-files).',
        parameters: { type: 'object', properties: { filter: { type: 'string', description: 'optional substring filter' } } },
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Read a UTF-8 text file from the worktree.',
        parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      },
    },
  ];
  if (mode === 'build') {
    tools.push({
      type: 'function',
      function: {
        name: 'write_file',
        description: 'Create or overwrite a UTF-8 text file inside the worktree.',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' }, content: { type: 'string' } },
          required: ['path', 'content'],
        },
      },
    });
    tools.push({
      type: 'function',
      function: {
        name: 'delete_file',
        description: 'Delete a file inside the worktree.',
        parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      },
    });
  }
  if (allowShell) {
    tools.push({
      type: 'function',
      function: {
        name: 'run_command',
        description: 'Run a shell command inside the worktree (build, test, inspect).',
        parameters: {
          type: 'object',
          properties: { command: { type: 'string' } },
          required: ['command'],
        },
      },
    });
  }
  if (toolbox) tools.push(...toolbox.tools);
  return tools;
}

async function executeTool(
  context: RunContext,
  call: ToolCall,
  toolbox: Toolbox | null,
): Promise<{ ok: boolean; detail: string; output: string }> {
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>;
  } catch {
    return { ok: false, detail: '参数不是合法 JSON', output: 'invalid arguments' };
  }
  const host = context.host;
  const worktree = context.worktree;
  try {
    if (call.function.name.startsWith('mcp__') && toolbox) {
      const args = (() => {
        try {
          return JSON.parse(call.function.arguments || '{}') as Record<string, unknown>;
        } catch {
          return {};
        }
      })();
      try {
        const output = await toolbox.call(call.function.name, args);
        return { ok: true, detail: call.function.name, output };
      } catch (error) {
        return { ok: false, detail: call.function.name, output: String(error) };
      }
    }
    switch (call.function.name) {
      case 'list_files': {
        const filter = typeof args.filter === 'string' ? args.filter.toLowerCase() : '';
        const files = (await listFiles(host, worktree)).filter((file) => !filter || file.toLowerCase().includes(filter));
        return { ok: true, detail: `${files.length} 个文件`, output: files.slice(0, 500).join('\n') };
      }
      case 'read_file': {
        const path = safeRelative(String(args.path ?? ''));
        if (!path) return { ok: false, detail: '非法路径', output: 'path outside worktree' };
        const content = await host.readFile(host.join(worktree, path));
        return { ok: true, detail: path, output: truncate(content.toString('utf8'), 40_000) };
      }
      case 'write_file': {
        const path = safeRelative(String(args.path ?? ''));
        if (!path) return { ok: false, detail: '非法路径', output: 'path outside worktree' };
        const content = String(args.content ?? '');
        const target = host.join(worktree, path);
        const parent = target.slice(0, Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\')));
        if (parent && parent.length > worktree.length) await host.mkdirp(parent);
        await host.writeFile(target, content);
        return { ok: true, detail: path, output: `wrote ${content.length} bytes` };
      }
      case 'delete_file': {
        const path = safeRelative(String(args.path ?? ''));
        if (!path) return { ok: false, detail: '非法路径', output: 'path outside worktree' };
        await host.rmrf(host.join(worktree, path));
        return { ok: true, detail: path, output: 'deleted' };
      }
      case 'run_command': {
        if (!context.agent?.permissions.remoteShell && context.machine.kind === 'ssh') {
          return { ok: false, detail: '未开启远程命令权限', output: 'remote shell is disabled for this agent' };
        }
        const command = String(args.command ?? '');
        const result = await context.host.execShell(command, { cwd: worktree, timeoutMs: 180_000 });
        const output = `${result.stdout}\n${result.stderr}`.trim();
        return { ok: result.code === 0, detail: `exit ${result.code}`, output: truncate(output || '(no output)', 20_000) };
      }
      case 'git_status': {
        const result = await git(host, worktree, ['status', '--short']);
        return { ok: true, detail: 'git status', output: result.stdout };
      }
      default:
        return { ok: false, detail: `未知工具 ${call.function.name}`, output: 'unknown tool' };
    }
  } catch (error) {
    return { ok: false, detail: truncate(String(error), 200), output: String(error) };
  }
}

function safeRelative(value: string): string | null {
  const normalized = value.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized || normalized.startsWith('/') || normalized.includes('..')) return null;
  return normalized;
}

function systemPrompt(context: RunContext): string {
  return `你是「易付云工作台」里的一个工程 Agent。你在一个隔离的 git worktree 中工作，改动通过差异交给人类审阅。
${context.agent?.role ? `你的角色：${context.agent.role}` : ''}
规则：
- 只修改完成当前任务所需的文件，保持项目既有风格与构建方式；
- 不要提交 git、不要切换分支、不要修改 worktree 之外的文件；
- 需要了解代码时先用 list_files / read_file 读取，再动手；
- 完成后用一段话总结改了什么、如何验证。`;
}

function userPrompt(context: RunContext): string {
  const { task, project, mode, planText, feedback } = context;
  const base = `项目：${project.name}（基线分支 ${project.baseBranch}）
任务 #${task.seq}：${task.title}

需求描述：
${task.spec || '（无详细描述）'}
`;
  if (mode === 'plan') {
    return `${base}
请先阅读相关文件，然后输出一份 Markdown 实施计划：目标、现状、方案步骤、涉及文件、风险与回滚、验收标准。
本阶段不要修改文件，计划就是你的最终回复。`;
  }
  return `${base}
${planText ? `已确认的计划：\n${planText}\n` : ''}
${context.memory ? `长期记忆：\n${context.memory}\n` : ''}
${context.skills ? `团队技能：\n${context.skills}\n` : ''}
${context.knowledge ? `知识库：\n${context.knowledge}\n` : ''}
${feedback ? `用户的最新反馈（优先处理）：\n${feedback}\n` : ''}
请在 worktree 内完成实现，用工具读写文件，最后用一段话总结。`;
}
