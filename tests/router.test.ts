import { describe, expect, it } from 'vitest';
import { applyLlmDecision, decideRoute, scoreTask, type RouteInput } from '../src/shared/router';
import { pickDecisionProvider } from '../src/server/route-service';

const base: RouteInput = {
  title: '给首页加订阅区块',
  spec: '在文章列表下方加一个订阅区块，静态占位即可。',
  tags: ['前端'],
  project: { fileCount: 20, languages: 3 },
  machine: { kind: 'local', git: true, node: true, claude: false, codex: false, concurrency: 3 },
  history: { attempts: 0, failures: 0 },
  available: { mock: true, claude: false, codex: false, api: false, providerCount: 0 },
};

describe('smart routing', () => {
  it('scores a small spec as light', () => {
    const scored = scoreTask(base);
    expect(scored.tier).toBe('light');
    expect(scored.score).toBeLessThan(35);
  });

  it('falls back to the simulator when nothing real is available', () => {
    const route = decideRoute(base);
    expect(route.runtime).toBe('mock');
    expect(route.reasonCode).toBe('mock-only');
  });

  it('uses the simulator with a hint when a CLI is detected but unverified', () => {
    const route = decideRoute({
      ...base,
      machine: { ...base.machine!, detectedClaude: true },
    });
    expect(route.runtime).toBe('mock');
    expect(route.reasonCode).toBe('cli-unverified');
  });

  it('routes light work to a verified CLI on the fast path', () => {
    const route = decideRoute({
      ...base,
      available: { ...base.available, claude: true },
      machine: { ...base.machine!, claude: true },
    });
    expect(route.runtime).toBe('cli:claude');
    expect(route.reasonCode).toBe('light-fast');
    expect(route.aiReview).toBe(false);
  });

  it('escalates cross-module work to heavy with plan/build split', () => {
    const heavy = decideRoute({
      ...base,
      title: '重构整个站点的数据库访问层并迁移权限模型',
      spec: [
        '这次要把站点从旧的数据库访问层整体迁移到新的仓储层，同时重写权限模型，涉及账号、角色、资源三类对象。',
        '数据库 migration 需要兼容线上存量数据，部署脚本与回滚方案要一并给出。',
        '',
        '验收：',
        '- [ ] 所有旧接口迁移完成，行为保持一致',
        '- [ ] 权限模型覆盖账号、角色、资源',
        '- [ ] 数据库迁移可重复执行且可回滚',
        '- [ ] 部署脚本在测试环境跑通',
        '- [ ] 关键路径有回归测试',
        '- [ ] 文档更新到最新的架构说明',
        '- [ ] 生产灰度验证通过',
      ].join('\n'),
      project: { fileCount: 1600, languages: 7 },
      available: { ...base.available, claude: true },
      machine: { ...base.machine!, claude: true },
    });
    expect(heavy.tier).toBe('heavy');
    expect(heavy.reasonCode).toBe('heavy-strong');
    expect(heavy.splitPlanBuild).toBe(true);
    expect(heavy.aiReview).toBe(true);
    expect(heavy.thinking).toBe('high');
  });

  it('never picks a runtime that cannot run on the machine', () => {
    const route = decideRoute({
      ...base,
      available: { ...base.available, claude: true, codex: true },
      machine: { ...base.machine!, kind: 'ssh', claude: false, codex: false },
    });
    expect(['mock', 'api:openai']).toContain(route.runtime);
    expect(route.reasonCode).toBe('remote-no-cli');
  });

  it('prefers the API executor on a remote host when a provider exists', () => {
    const route = decideRoute({
      ...base,
      available: { mock: true, claude: false, codex: false, api: true, providerCount: 1 },
      machine: { ...base.machine!, kind: 'ssh' },
    });
    expect(route.runtime).toBe('api:openai');
    expect(route.reasonCode).toBe('remote-no-cli');
  });
});

describe('decision model routing', () => {
  it('applies a valid model decision', () => {
    const heuristic = decideRoute({
      ...base,
      available: { mock: true, claude: true, codex: false, api: false, providerCount: 1 },
      machine: { ...base.machine!, claude: true },
    });
    const applied = applyLlmDecision(
      heuristic,
      { tier: 'heavy', runtime: 'cli:claude', thinking: 'high', splitPlanBuild: true, aiReview: true, reason: '跨模块改动，需要分离规划' },
      ['mock', 'cli:claude'],
    );
    expect(applied.decidedBy).toBe('llm');
    expect(applied.reasonCode).toBe('llm-decided');
    expect(applied.tier).toBe('heavy');
    expect(applied.runtime).toBe('cli:claude');
    expect(applied.executor).toBe('cli');
    expect(applied.splitPlanBuild).toBe(true);
    expect(applied.thinking).toBe('high');
  });

  it('falls back when the model picks a runtime that is not available', () => {
    const heuristic = decideRoute(base);
    const applied = applyLlmDecision(heuristic, { runtime: 'cli:codex', tier: 'heavy' }, ['mock']);
    expect(applied.decidedBy).toBe('heuristic');
    expect(applied.reasonCode).toBe('llm-failed');
    expect(applied.runtime).toBe(heuristic.runtime);
    expect(applied.tier).toBe(heuristic.tier);
  });

  it('keeps heuristic values for unknown tier or thinking levels', () => {
    const heuristic = decideRoute(base);
    const applied = applyLlmDecision(heuristic, { runtime: 'mock', tier: 'extreme', thinking: 'max' }, ['mock']);
    expect(applied.tier).toBe(heuristic.tier);
    expect(applied.thinking).toBe(heuristic.thinking);
    expect(applied.runtime).toBe('mock');
  });
});

describe('model selection', () => {
  it('maps the complexity tier to a Claude model alias', () => {
    const light = decideRoute({
      ...base,
      available: { mock: true, claude: true, codex: false, api: false, providerCount: 0 },
      machine: { ...base.machine!, claude: true },
    });
    expect(light.runtime).toBe('cli:claude');
    expect(light.model).toBe('haiku');

    const heavyInput: RouteInput = {
      ...base,
      title: '重构整个站点的数据库访问层并迁移权限模型',
      spec: [
        '这次要把站点从旧的数据库访问层整体迁移到新的仓储层，同时重写权限模型，涉及账号、角色、资源三类对象。',
        '数据库 migration 需要兼容线上存量数据，部署脚本与回滚方案要一并给出。',
        '',
        '验收：',
        '- [ ] 所有旧接口迁移完成，行为保持一致',
        '- [ ] 权限模型覆盖账号、角色、资源',
        '- [ ] 数据库迁移可重复执行且可回滚',
        '- [ ] 部署脚本在测试环境跑通',
        '- [ ] 关键路径有回归测试',
        '- [ ] 文档更新到最新的架构说明',
        '- [ ] 生产灰度验证通过',
      ].join('\n'),
      project: { fileCount: 1600, languages: 7 },
      available: { mock: true, claude: true, codex: false, api: false, providerCount: 0 },
      machine: { ...base.machine!, claude: true },
    };
    const heavy = decideRoute(heavyInput);
    expect(heavy.tier).toBe('heavy');
    expect(heavy.model).toBe('opus');
  });

  it('accepts a model from the decision model only when it matches the runtime', () => {
    const route = decideRoute({
      ...base,
      available: { mock: true, claude: true, codex: false, api: false, providerCount: 1 },
      machine: { ...base.machine!, claude: true },
    });
    const allowed = applyLlmDecision(route, { runtime: 'cli:claude', model: 'opus' }, ['mock', 'cli:claude']);
    expect(allowed.model).toBe('opus');

    const invalid = applyLlmDecision(route, { runtime: 'cli:claude', model: 'gpt-4o' }, ['mock', 'cli:claude']);
    expect(invalid.model).toBe(route.model);
    expect(invalid.decidedBy).toBe('llm');
  });
});


describe('decision provider selection', () => {
  it('honours the configured channel and falls back to the first usable one', () => {
    const providers = [
      { id: 'a', hasKey: false },
      { id: 'b', hasKey: true },
      { id: 'c', hasKey: true },
    ];
    expect(pickDecisionProvider(providers, 'c')?.id).toBe('c');
    expect(pickDecisionProvider(providers, 'a')?.id).toBe('b');
    expect(pickDecisionProvider(providers, null)?.id).toBe('b');
    expect(pickDecisionProvider([{ id: 'x', hasKey: false }], 'x')).toBeNull();
  });
});

describe('agent runtime preference', () => {
  it('treats mock binding as no preference so a verified CLI can still win', () => {
    const route = decideRoute({
      ...base,
      preferredRuntime: 'mock',
      preferredThinking: 'high',
      available: { mock: true, claude: true, codex: true, api: false, providerCount: 0, cliRuntimes: ['cli:claude', 'cli:codex'] },
      machine: { ...base.machine!, claude: true, codex: true, cliRuntimes: ['cli:claude', 'cli:codex'] },
    });
    expect(route.runtime).toBe('cli:claude');
    expect(route.thinking).toBe('high');
    expect(route.reasonCode).toBe('light-fast');
  });

  it('prefers the agent-bound CLI when it is verified on the machine', () => {
    const route = decideRoute({
      ...base,
      preferredRuntime: 'cli:codex',
      preferredThinking: 'medium',
      available: { mock: true, claude: true, codex: true, api: false, providerCount: 0, cliRuntimes: ['cli:claude', 'cli:codex'] },
      machine: { ...base.machine!, claude: true, codex: true, cliRuntimes: ['cli:claude', 'cli:codex'] },
    });
    expect(route.runtime).toBe('cli:codex');
    expect(route.executor).toBe('cli');
    expect(route.reasonCode).toBe('agent-prefer');
    expect(route.thinking).toBe('medium');
  });

  it('ignores an unbound CLI preference that the machine cannot run', () => {
    const route = decideRoute({
      ...base,
      preferredRuntime: 'cli:codex',
      available: { mock: true, claude: true, codex: false, api: false, providerCount: 0, cliRuntimes: ['cli:claude'] },
      machine: { ...base.machine!, claude: true, codex: false, cliRuntimes: ['cli:claude'] },
    });
    expect(route.runtime).toBe('cli:claude');
    expect(route.reasonCode).toBe('light-fast');
  });

  it('prefers the agent-bound API executor when a provider is ready', () => {
    const route = decideRoute({
      ...base,
      preferredRuntime: 'api:openai',
      preferredModel: 'gpt-4o-mini',
      available: { mock: true, claude: true, codex: false, api: true, providerCount: 1, cliRuntimes: ['cli:claude'] },
      machine: { ...base.machine!, claude: true, cliRuntimes: ['cli:claude'] },
    });
    expect(route.runtime).toBe('api:openai');
    expect(route.executor).toBe('api');
    expect(route.reasonCode).toBe('agent-prefer');
    expect(route.model).toBe('gpt-4o-mini');
  });
});
