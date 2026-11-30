import { describe, expect, it } from 'vitest';
import { AGENT_ROLE_HINTS, DEFAULT_AGENTS } from '../src/shared/agents';
import { suggestAgentModelRole } from '../src/shared/yunapi';

function pickByHints(text: string) {
  const candidates = DEFAULT_AGENTS.filter((agent) => agent.name !== '总管');
  for (const hint of AGENT_ROLE_HINTS) {
    if (hint.agent.test(text) || hint.keywords.test(text)) {
      const match = candidates.find((agent) => hint.agent.test(agent.name));
      if (match) return match.name;
    }
  }
  return candidates[0]?.name ?? null;
}

describe('default agent roster', () => {
  it('covers a full delivery team', () => {
    const names = DEFAULT_AGENTS.map((agent) => agent.name);
    expect(names).toEqual([
      '总管',
      '架构师',
      '前端工程师',
      '后端工程师',
      '运维工程师',
      '评审官',
      '测试工程师',
      '安全工程师',
      '文档工程师',
    ]);
    expect(new Set(names).size).toBe(names.length);
  });

  it('maps every default agent to a Yunapi model tier', () => {
    for (const agent of DEFAULT_AGENTS) {
      expect(['chief', 'reviewer', 'worker']).toContain(suggestAgentModelRole(agent));
    }
  });

  it('routes common keywords to specialized roles', () => {
    expect(pickByHints('先写一套模块划分与接口契约')).toBe('架构师');
    expect(pickByHints('调整首页样式与交互')).toBe('前端工程师');
    expect(pickByHints('补一个 REST 接口和持久化')).toBe('后端工程师');
    expect(pickByHints('把 Docker 部署流水线跑通')).toBe('运维工程师');
    expect(pickByHints('补回归用例覆盖边界')).toBe('测试工程师');
    expect(pickByHints('检查鉴权与注入风险')).toBe('安全工程师');
    expect(pickByHints('更新 README 与变更说明')).toBe('文档工程师');
    expect(pickByHints('做一次 code review')).toBe('评审官');
  });
});
