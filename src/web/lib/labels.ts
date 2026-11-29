import type { RuntimeId } from '../../shared/types';
import type { RouteReasonCode } from '../../shared/router';

export function runtimeLabel(runtime: RuntimeId | string | null | undefined): string {
  switch (runtime) {
    case 'cli:claude':
      return 'Claude Code';
    case 'cli:codex':
      return 'Codex';
    case 'api:openai':
      return 'API 模型';
    case 'mock':
    default:
      return '内置模拟器';
  }
}

export function reasonText(code: RouteReasonCode | string | undefined, language: string): string {
  const zh: Record<string, string> = {
    'mock-only': '没有可用的真实执行器，先用内置模拟器演示完整闭环',
    'cli-unverified': '检测到 CLI Agent，但还没验证登录状态，先用模拟器',
    'light-fast': '任务面小、风险低，用快模型一轮做完',
    'standard-main': '中等复杂度，主力模型独立完成并做一次自审',
    'heavy-strong': '跨模块/高风险：规划与构建分离、高思考档、默认开启 AI 复审',
    'remote-no-cli': '远端没有 CLI Agent，按可用能力选择执行器',
    'user-override': '你手动指定了执行器',
    'llm-decided': '由决策模型选择执行器',
    'llm-failed': '决策模型不可用或给出了无效结果，已回退到规则路由',
  };
  const en: Record<string, string> = {
    'mock-only': 'No real executor available — the built-in simulator demonstrates the full loop',
    'cli-unverified': 'A CLI agent is installed but not verified yet, so the simulator is used',
    'light-fast': 'Small, low-risk task — one pass on a fast model',
    'standard-main': 'Moderate complexity — main model with a self-review pass',
    'heavy-strong': 'Cross-module / high risk — plan and build split, deep thinking, AI review on',
    'remote-no-cli': 'The remote host has no CLI agent; the route follows what it can run',
    'user-override': 'You picked the executor manually',
    'llm-decided': 'Chosen by the decision model',
    'llm-failed': 'The decision model was unavailable or returned an invalid route; fell back to rules',
  };
  return (language === 'en-US' ? en : zh)[code ?? ''] ?? (language === 'en-US' ? 'Heuristic route' : '按规则选择的路由');
}

export function signalLabel(key: string, language: string): string {
  const zh: Record<string, string> = {
    specSize: '需求体量',
    surface: '代码面',
    scope: '跨模块程度',
    risk: '风险',
    history: '历史失败',
    machine: '执行环境',
  };
  const en: Record<string, string> = {
    specSize: 'Spec size',
    surface: 'Code surface',
    scope: 'Cross-module',
    risk: 'Risk',
    history: 'Past failures',
    machine: 'Environment',
  };
  return (language === 'en-US' ? en : zh)[key] ?? key;
}
