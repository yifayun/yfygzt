import type { Route, RouteSignal, RuntimeId, Tier, ThinkingLevel } from './types';
import { isValidModelForRuntime } from './runtimes';

export interface RouterAvailability {
  mock: boolean;
  claude: boolean;
  codex: boolean;
  api: boolean;
  providerCount: number;
  /** Detected CLI runtime ids, ordered by preference. */
  cliRuntimes?: string[];
}

export interface RouterMachine {
  kind: 'local' | 'ssh' | 'cloud' | 'wsl';
  git: boolean;
  node: boolean;
  claude: boolean;
  codex: boolean;
  detectedClaude?: boolean;
  detectedCodex?: boolean;
  /** CLI runtimes detected on this machine (verified or not). */
  cliRuntimes?: string[];
  concurrency: number;
}

export interface RouteInput {
  title: string;
  spec: string;
  tags: string[];
  project: { fileCount: number; languages: number };
  machine: RouterMachine | null;
  history: { attempts: number; failures: number };
  available: RouterAvailability;
  /** Agent-bound runtime. `mock` means "no preference" so heuristics can still pick a real CLI. */
  preferredRuntime?: RuntimeId | string | null;
  preferredThinking?: ThinkingLevel | null;
  preferredModel?: string | null;
}

export type RouteReasonCode =
  | 'mock-only'
  | 'cli-unverified'
  | 'light-fast'
  | 'standard-main'
  | 'heavy-strong'
  | 'remote-no-cli'
  | 'agent-prefer'
  | 'user-override'
  | 'llm-decided'
  | 'llm-failed';

export interface RouteDecision extends Route {
  reasonCode: RouteReasonCode;
}

const HEAVY_HINTS = [
  '重构',
  '迁移',
  '架构',
  '全站',
  '跨模块',
  '数据库',
  '权限',
  '部署',
  '上线',
  'refactor',
  'migrate',
  'architecture',
  'database',
  'permission',
  'deploy',
  'across',
  'rewrite',
];

const RISK_HINTS = [
  '安全',
  '支付',
  '数据',
  '删除',
  '生产',
  '回滚',
  '兼容',
  'security',
  'payment',
  'data',
  'delete',
  'production',
  'rollback',
  'breaking',
];

function countAcceptanceLines(spec: string): number {
  return spec
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[-*]\s+\[[ x]\]/.test(line) || /^[-*]\s+/.test(line)).length;
}

function includesAny(text: string, hints: string[]): string[] {
  const lower = text.toLowerCase();
  return hints.filter((hint) => lower.includes(hint.toLowerCase()));
}

/** Heuristic complexity score in 0..100, with the evidence that produced it. */
export function scoreTask(input: RouteInput): {
  score: number;
  tier: Tier;
  signals: RouteSignal[];
} {
  const specText = `${input.title}\n${input.spec}`;
  const specLength = specText.trim().length;
  const acceptance = countAcceptanceLines(input.spec);

  const specScore = Math.min(1, specLength / 900) * 0.6 + Math.min(1, acceptance / 6) * 0.4;
  const surfaceScore = Math.min(
    1,
    input.project.fileCount / 800 + (input.project.languages > 4 ? 0.15 : 0),
  );
  const heavyHits = includesAny(specText, HEAVY_HINTS);
  const heavyScore = Math.min(1, heavyHits.length / 4 + (input.project.fileCount > 1500 ? 0.2 : 0));
  const riskScore = Math.min(1, includesAny(specText, RISK_HINTS).length / 3);
  const historyScore =
    input.history.attempts === 0 ? 0 : Math.min(1, input.history.failures / input.history.attempts);

  const signals: RouteSignal[] = [
    {
      key: 'specSize',
      weight: 0.24,
      value: Math.round(specScore * 100),
      hint: `${specLength} 字 / ${acceptance} 条要点`,
    },
    {
      key: 'surface',
      weight: 0.24,
      value: Math.round(surfaceScore * 100),
      hint: `${input.project.fileCount} 个文件 / ${input.project.languages} 种语言`,
    },
    {
      key: 'scope',
      weight: 0.2,
      value: Math.round(heavyScore * 100),
      hint: heavyHits.length ? heavyHits.slice(0, 3).join('、') : '无跨模块信号',
    },
    {
      key: 'risk',
      weight: 0.14,
      value: Math.round(riskScore * 100),
      hint: includesAny(specText, RISK_HINTS).slice(0, 3).join('、') || '无风险标签',
    },
    {
      key: 'history',
      weight: 0.1,
      value: Math.round(historyScore * 100),
      hint: input.history.attempts ? `${input.history.failures}/${input.history.attempts} 次失败` : '首次执行',
    },
    {
      key: 'machine',
      weight: 0.08,
      value: input.machine ? (input.machine.kind === 'ssh' ? 60 : 40) : 50,
      hint: !input.machine
        ? '未绑定机器'
        : input.machine.kind === 'ssh'
          ? `SSH 机器${input.machine.git ? '' : '（缺少 git）'}`
          : '本地机器',
    },
  ];

  const score =
    specScore * 0.24 +
    surfaceScore * 0.24 +
    heavyScore * 0.2 +
    riskScore * 0.14 +
    historyScore * 0.1 +
    (input.machine?.kind === 'ssh' ? 0.06 : 0.04);

  const normalized = Math.round(Math.min(1, Math.max(0, score)) * 100);
  const tier: Tier = normalized < 35 ? 'light' : normalized < 70 ? 'standard' : 'heavy';
  return { score: normalized, tier, signals };
}

function thinkingFor(tier: Tier): ThinkingLevel {
  return tier === 'light' ? 'low' : tier === 'standard' ? 'medium' : 'high';
}

/**
 * Pick an execution route from the complexity tier and what is actually
 * available. Never returns a route whose runtime cannot run here.
 */
/** Claude Code accepts these aliases and maps them to the latest models. */
export function claudeModelForTier(tier: Tier): string {
  return tier === 'light' ? 'haiku' : tier === 'standard' ? 'sonnet' : 'opus';
}

export function decideRoute(input: RouteInput): RouteDecision {
  const route = decideRouteBase(input);
  if (route.runtime === 'cli:claude' && !route.model) {
    route.model = claudeModelForTier(route.tier);
  }
  return applyAgentPreference(route, input);
}

/** Prefer a concrete Agent binding when that runtime can actually run here. */
function applyAgentPreference(route: RouteDecision, input: RouteInput): RouteDecision {
  const preferred = input.preferredRuntime?.trim() || null;
  const usableCli = input.available.cliRuntimes ?? [
    ...(input.available.claude ? ['cli:claude'] : []),
    ...(input.available.codex ? ['cli:codex'] : []),
  ];
  const apiReady = input.available.api && input.available.providerCount > 0;
  let next: RouteDecision = route;

  if (preferred) {
    if (preferred === 'mock' && route.runtime !== 'mock') {
      next = {
        ...route,
        runtime: 'mock',
        executor: 'mock',
        model: null,
        reasonCode: 'agent-prefer',
        reason: '优先采用 Agent 绑定的内置模拟器',
      };
    } else if (preferred.startsWith('cli:') && usableCli.includes(preferred) && preferred !== route.runtime) {
      next = {
        ...route,
        runtime: preferred as RuntimeId,
        executor: 'cli',
        model: preferred === 'cli:claude' ? route.model ?? claudeModelForTier(route.tier) : null,
        reasonCode: 'agent-prefer',
        reason: `优先采用 Agent 绑定的执行器（${preferred}）`,
      };
    } else if (preferred === 'api:openai' && apiReady && preferred !== route.runtime) {
      next = {
        ...route,
        runtime: 'api:openai',
        executor: 'api',
        model: null,
        reasonCode: 'agent-prefer',
        reason: '优先采用 Agent 绑定的 API 执行器',
      };
    }
  }

  const thinking = input.preferredThinking ?? next.thinking;
  const preferredModel = input.preferredModel?.trim() || null;
  const model =
    preferredModel && isValidModelForRuntime(next.runtime, preferredModel) ? preferredModel : next.model;
  if (thinking === next.thinking && model === next.model) return next;
  return { ...next, thinking, model };
}

function decideRouteBase(input: RouteInput): RouteDecision {
  const { score, tier, signals } = scoreTask(input);
  const machine = input.machine;
  const machineCli =
    machine?.cliRuntimes ??
    [
      ...(machine?.claude || machine?.detectedClaude ? ['cli:claude'] : []),
      ...(machine?.codex || machine?.detectedCodex ? ['cli:codex'] : []),
    ];
  const usableCli =
    input.available.cliRuntimes ??
    [
      ...(machine ? (machine.claude && input.available.claude ? ['cli:claude'] : []) : input.available.claude ? ['cli:claude'] : []),
      ...(machine ? (machine.codex && input.available.codex ? ['cli:codex'] : []) : input.available.codex ? ['cli:codex'] : []),
    ];
  const apiReady = input.available.api && input.available.providerCount > 0;
  const remoteWithoutCli = machine?.kind === 'ssh' && machineCli.length === 0;

  const base = {
    tier,
    thinking: thinkingFor(tier),
    signals: signals.map((s) => ({ ...s, weight: s.weight })),
    score,
    decidedBy: 'heuristic' as const,
    model: null as string | null,
  };

  if (!input.available.mock && usableCli.length === 0 && !apiReady) {
    return {
      ...base,
      executor: 'mock',
      runtime: 'mock',
      splitPlanBuild: false,
      aiReview: false,
      reason: '没有可用的执行器，使用内置模拟器',
      reasonCode: 'mock-only',
    };
  }

  const detectedUnverified = machineCli.length > 0 && usableCli.length === 0;
  if (detectedUnverified && !apiReady) {
    return {
      ...base,
      executor: 'mock',
      runtime: 'mock',
      splitPlanBuild: false,
      aiReview: false,
      reason: '检测到 CLI Agent，但还没验证登录状态；先用模拟执行器，验证后自动改走真实 CLI',
      reasonCode: 'cli-unverified',
    };
  }

  const preferCli = usableCli.length > 0;
  const cliRuntime = usableCli[0] ?? 'cli:claude';

  if (remoteWithoutCli) {
    if (apiReady) {
      return {
        ...base,
        executor: 'api',
        runtime: 'api:openai',
        splitPlanBuild: tier === 'heavy',
        aiReview: tier === 'heavy',
        reason: '远端没有安装 CLI Agent，改用 API 执行器',
        reasonCode: 'remote-no-cli',
      };
    }
    return {
      ...base,
      executor: 'mock',
      runtime: 'mock',
      splitPlanBuild: false,
      aiReview: false,
      reason: '远端缺少 CLI 与 API Key，退化为模拟执行',
      reasonCode: 'remote-no-cli',
    };
  }

  if (tier === 'light') {
    if (preferCli) {
      return {
        ...base,
        executor: 'cli',
        runtime: cliRuntime,
        splitPlanBuild: false,
        aiReview: false,
        reason: '任务面小、风险低，用快模型一轮做完',
        reasonCode: 'light-fast',
      };
    }
    if (apiReady) {
      return {
        ...base,
        executor: 'api',
        runtime: 'api:openai',
        splitPlanBuild: false,
        aiReview: false,
        reason: '任务面小，调用 API 快模型直接执行',
        reasonCode: 'light-fast',
      };
    }
    return {
      ...base,
      executor: 'mock',
      runtime: 'mock',
      splitPlanBuild: false,
      aiReview: false,
      reason: '未配置真实执行器，使用内置模拟器演示完整流程',
      reasonCode: 'mock-only',
    };
  }

  if (tier === 'standard') {
    if (preferCli) {
      return {
        ...base,
        executor: 'cli',
        runtime: cliRuntime,
        splitPlanBuild: false,
        aiReview: true,
        reason: '中等复杂度，主力模型独立完成并做一次自审',
        reasonCode: 'standard-main',
      };
    }
    if (apiReady) {
      return {
        ...base,
        executor: 'api',
        runtime: 'api:openai',
        splitPlanBuild: false,
        aiReview: true,
        reason: '中等复杂度，API 主力模型执行并做一次自审',
        reasonCode: 'standard-main',
      };
    }
    return {
      ...base,
      executor: 'mock',
      runtime: 'mock',
      splitPlanBuild: false,
      aiReview: false,
      reason: '未配置真实执行器，使用内置模拟器演示完整流程',
      reasonCode: 'mock-only',
    };
  }

  // heavy
  if (preferCli) {
    return {
      ...base,
      executor: 'cli',
      runtime: cliRuntime,
      splitPlanBuild: true,
      aiReview: true,
      reason: '跨模块/高风险任务：规划与构建分离、高思考档、默认开启 AI 复审',
      reasonCode: 'heavy-strong',
    };
  }
  if (apiReady) {
    return {
      ...base,
      executor: 'api',
      runtime: 'api:openai',
      splitPlanBuild: true,
      aiReview: true,
      reason: '跨模块任务：API 强模型规划与构建分离，并做 AI 复审',
      reasonCode: 'heavy-strong',
    };
  }
  return {
    ...base,
    executor: 'mock',
    runtime: 'mock',
    splitPlanBuild: false,
    aiReview: false,
    reason: '未配置真实执行器，使用内置模拟器演示完整流程',
    reasonCode: 'mock-only',
  };
}

export function tierLabel(tier: Tier): string {
  return tier === 'light' ? '轻' : tier === 'standard' ? '中' : '重';
}

export interface LlmDecision {
  tier?: string;
  runtime?: string;
  model?: string;
  thinking?: string;
  splitPlanBuild?: boolean;
  aiReview?: boolean;
  reason?: string;
}



const TIERS: Tier[] = ['light', 'standard', 'heavy'];
const THINKING: ThinkingLevel[] = ['low', 'medium', 'high'];

/**
 * Applies a decision-model answer on top of the heuristic route.
 * Anything the model returns that is not actually executable falls back to the
 * heuristic result, so a bad answer can never break a run.
 */
export function applyLlmDecision(base: Route, decision: LlmDecision, allowedRuntimes: RuntimeId[]): Route {
  const runtime = allowedRuntimes.includes(decision.runtime as RuntimeId) ? (decision.runtime as RuntimeId) : null;
  if (!runtime) {
    return { ...base, decidedBy: 'heuristic', reasonCode: 'llm-failed', reason: '决策模型给出了不可用的执行器，已回退到规则路由' };
  }
  const tier = TIERS.includes(decision.tier as Tier) ? (decision.tier as Tier) : base.tier;
  const thinking = THINKING.includes(decision.thinking as ThinkingLevel) ? (decision.thinking as ThinkingLevel) : base.thinking;
  const decisionModel = decision.model?.trim();
  const model = decisionModel && isValidModelForRuntime(runtime, decisionModel) ? decisionModel : base.model;
  return {
    ...base,
    tier,
    thinking,
    runtime,
    model,
    executor: runtime === 'mock' ? 'mock' : runtime.startsWith('cli') ? 'cli' : 'api',
    splitPlanBuild: decision.splitPlanBuild !== undefined ? Boolean(decision.splitPlanBuild) : base.splitPlanBuild,
    aiReview: decision.aiReview !== undefined ? Boolean(decision.aiReview) : base.aiReview,
    decidedBy: 'llm',
    reasonCode: 'llm-decided',
    reason: (decision.reason ?? base.reason).slice(0, 240),
  };
}
