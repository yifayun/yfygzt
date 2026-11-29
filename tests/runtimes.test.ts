import { describe, expect, it } from 'vitest';
import {
  RUNTIME_PRESETS,
  buildRuntimeArgv,
  isValidModelForRuntime,
  orderRuntimes,
  presetById,
  runtimeName,
} from '../src/shared/runtimes';

const SUPPORTED = [
  'Claude Code',
  'Codex',
  'Grok Build',
  'Cursor',
  'Antigravity',
  'Devin',
  'GitHub Copilot',
  'Gemini CLI',
  'omp',
  'OpenCode',
  'Qwen Code',
  'Droid',
  'Cline',
  'DeepSeek Harness',
  'Hermes Agent',
  'Qoder CLI',
  'OpenClaw',
  'Amp',
  'Kiro CLI',
  'Auggie',
  'ZCode',
  'fx',
  'Muse Code',
  'DeepSeek CLI',
];

describe('runtime presets', () => {
  it('covers every CLI in the supported list', () => {
    const names = new Set(RUNTIME_PRESETS.map((preset) => preset.name));
    for (const name of SUPPORTED) expect(names.has(name), name).toBe(true);
  });

  it('builds stdin argv for Claude with a model and no prompt argument', () => {
    const preset = presetById('cli:claude')!;
    const argv = buildRuntimeArgv(preset, 'hello prompt', 'haiku');
    expect(argv[0]).toBe('claude');
    expect(argv).toContain('--model');
    expect(argv).toContain('haiku');
    expect(argv).not.toContain('hello prompt');
  });

  it('substitutes the prompt for argument-style CLIs', () => {
    const preset = presetById('cli:gemini')!;
    const argv = buildRuntimeArgv(preset, 'hello prompt', null);
    expect(argv).toContain('hello prompt');
    expect(argv).toContain('--output-format');
  });

  it('orders runtimes by priority', () => {
    const ordered = orderRuntimes(['cli:muse', 'cli:codex', 'cli:gemini']);
    expect(ordered).toEqual(['cli:codex', 'cli:gemini', 'cli:muse']);
  });

  it('validates models per runtime', () => {
    expect(isValidModelForRuntime('cli:claude', 'sonnet')).toBe(true);
    expect(isValidModelForRuntime('cli:claude', 'gpt-4o')).toBe(false);
    expect(isValidModelForRuntime('cli:gemini', 'gemini-2.5-pro')).toBe(true);
    expect(isValidModelForRuntime('api:openai', 'deepseek-chat')).toBe(false);
  });

  it('labels built-in runtimes', () => {
    expect(runtimeName('mock')).toBe('内置模拟器');
    expect(runtimeName('api:openai')).toBe('内置 (pi) / API 模型');
    expect(runtimeName('cli:claude')).toBe('Claude Code');
  });
});
