import type { RuntimeId } from './types';

export type PromptMode = 'stdin' | 'arg';
export type OutputParser = 'claude-json' | 'codex-json' | 'gemini-json' | 'plain';

export interface RuntimePreset {
  /** Runtime id persisted on agents/routes. */
  id: RuntimeId;
  /** Display name. */
  name: string;
  /** Executable to look for on the machine. */
  binary: string;
  /** How the prompt is delivered. */
  promptMode: PromptMode;
  /** Static argv template; `{prompt}` / `{model}` are substituted. */
  args: string[];
  /** Extra flag used when a model is configured and the template has no {model}. */
  modelFlag?: string;
  parser: OutputParser;
  /** Lower is tried first when several CLIs are available. */
  priority: number;
  /** Flags known to be uncertain; the UI marks them as experimental. */
  experimental?: boolean;
  /** One-line hint shown in the UI. */
  hint?: string;
}

const cli = (id: string, name: string, binary: string, priority: number, extra: Partial<RuntimePreset> = {}): RuntimePreset => ({
  id: `cli:${id}`,
  name,
  binary,
  promptMode: 'arg',
  args: ['-p', '{prompt}'],
  parser: 'plain',
  priority,
  ...extra,
});

/**
 * Built-in runtime presets. Anything that cannot be detected on a machine is
 * simply unavailable; anything whose CLI accepts different flags can be tuned
 * per preset later without touching the engine.
 */
export const RUNTIME_PRESETS: RuntimePreset[] = [
  {
    id: 'cli:claude',
    name: 'Claude Code',
    binary: 'claude',
    promptMode: 'stdin',
    args: ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits'],
    modelFlag: '--model',
    parser: 'claude-json',
    priority: 10,
    hint: 'claude -p，提示词走 stdin',
  },
  {
    id: 'cli:codex',
    name: 'Codex',
    binary: 'codex',
    promptMode: 'stdin',
    args: ['exec', '--json', '--skip-git-repo-check', '-s', 'workspace-write'],
    modelFlag: '-m',
    parser: 'codex-json',
    priority: 11,
    hint: 'codex exec --json，提示词走 stdin',
  },
  cli('gemini', 'Gemini CLI', 'gemini', 12, { args: ['-p', '{prompt}', '--output-format', 'json'], modelFlag: '-m', parser: 'gemini-json' }),
  cli('qwen', 'Qwen Code', 'qwen', 13, { args: ['-p', '{prompt}', '--output-format', 'json'], modelFlag: '-m', parser: 'gemini-json' }),
  cli('cursor', 'Cursor', 'cursor-agent', 14, { args: ['-p', '{prompt}', '--output-format', 'text'], modelFlag: '--model', experimental: true }),
  cli('copilot', 'GitHub Copilot', 'copilot', 15, { args: ['-p', '{prompt}', '--allow-all-tools'], experimental: true }),
  cli('opencode', 'OpenCode', 'opencode', 16, { args: ['run', '{prompt}'], modelFlag: '--model', experimental: true }),
  cli('grok', 'Grok Build', 'grok', 17, { experimental: true }),
  cli('antigravity', 'Antigravity', 'antigravity', 18, { experimental: true }),
  cli('devin', 'Devin', 'devin', 19, { experimental: true }),
  cli('droid', 'Droid', 'droid', 20, { args: ['exec', '{prompt}'], experimental: true }),
  cli('cline', 'Cline', 'cline', 21, { experimental: true }),
  cli('omp', 'omp', 'omp', 22, { experimental: true }),
  cli('hermes', 'Hermes Agent', 'hermes', 23, { experimental: true }),
  cli('qoder', 'Qoder CLI', 'qoder-cli', 24, {
    experimental: true,
    hint: 'Qoder CLI 需单独安装；IDE 自带的 qoder 启动器不算',
  }),
  cli('openclaw', 'OpenClaw', 'openclaw', 25, { experimental: true }),
  cli('amp', 'Amp', 'amp', 26, { args: ['-x', '{prompt}'], experimental: true }),
  cli('kiro', 'Kiro CLI', 'kiro', 27, { experimental: true }),
  cli('auggie', 'Auggie', 'auggie', 28, { experimental: true }),
  cli('zcode', 'ZCode', 'zcode', 29, { experimental: true }),
  cli('fx', 'fx', 'fx', 30, { experimental: true }),
  cli('muse', 'Muse Code', 'muse', 31, { experimental: true }),
  {
    id: 'cli:dsh',
    name: 'DeepSeek Harness',
    binary: 'dsh',
    promptMode: 'stdin',
    args: ['--profile', 'headless', '-'],
    parser: 'plain',
    priority: 32,
    experimental: true,
    hint: 'dsh --profile headless -（提示词走 stdin，需要 DEEPSEEK_API_KEY）',
  },
  cli('deepseek', 'DeepSeek CLI', 'deepseek', 33, { experimental: true }),
];

export const PRESET_BY_ID = new Map(RUNTIME_PRESETS.map((preset) => [preset.id, preset]));

export function presetById(id: string | null | undefined): RuntimePreset | null {
  if (!id) return null;
  return PRESET_BY_ID.get(id) ?? null;
}

export function runtimeName(id: string): string {
  if (id === 'mock') return '内置模拟器';
  if (id === 'api:openai') return '内置 (pi) / API 模型';
  return presetById(id)?.name ?? id;
}

/** Available CLI runtimes ordered by priority. */
export function orderRuntimes(ids: string[]): string[] {
  return [...ids].sort((a, b) => (presetById(a)?.priority ?? 999) - (presetById(b)?.priority ?? 999));
}

/** Builds argv for a preset. */
export function buildRuntimeArgv(preset: RuntimePreset, prompt: string, model: string | null): string[] {
  const args = preset.args.map((arg) => arg.replace('{prompt}', prompt).replace('{model}', model ?? ''));
  if (model && preset.modelFlag && !preset.args.includes('{model}')) args.push(preset.modelFlag, model);
  return [preset.binary, ...args];
}

export function isValidModelForRuntime(runtime: string, model: string): boolean {
  if (runtime === 'cli:claude') return /^(haiku|sonnet|opus)(-[\w.]+)?$/i.test(model);
  if (runtime.startsWith('cli:')) return /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,60}$/.test(model);
  if (runtime === 'api:openai') return /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,80}$/.test(model);
  return false;
}
