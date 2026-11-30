import { describe, expect, it } from 'vitest';
import { YUNAPI, findYunapiProvider, isYunapiBaseUrl, suggestAgentModelRole } from '../src/shared/yunapi';

describe('yunapi helpers', () => {
  it('recognizes the built-in base URL', () => {
    expect(isYunapiBaseUrl(YUNAPI.baseUrl)).toBe(true);
    expect(isYunapiBaseUrl('https://api.yunapi.sbs')).toBe(true);
    expect(isYunapiBaseUrl('https://api.yunapi.sbs/v1/')).toBe(true);
    expect(isYunapiBaseUrl('https://api.deepseek.com/v1')).toBe(false);
  });

  it('finds the channel by fixed id or base URL', () => {
    const byId = findYunapiProvider([{ id: YUNAPI.id, baseUrl: 'https://other.example/v1' }]);
    expect(byId?.id).toBe(YUNAPI.id);
    const byUrl = findYunapiProvider([{ id: 'prov_other', baseUrl: YUNAPI.baseUrl }]);
    expect(byUrl?.id).toBe('prov_other');
    expect(findYunapiProvider([{ id: 'prov_x', baseUrl: 'https://api.openai.com/v1' }])).toBeNull();
  });

  it('classifies agents for model splitting', () => {
    expect(suggestAgentModelRole({ name: '总管', role: '拆解目标' })).toBe('chief');
    expect(suggestAgentModelRole({ name: '架构师', role: '方案与边界' })).toBe('chief');
    expect(suggestAgentModelRole({ name: '评审官', role: '审阅计划' })).toBe('reviewer');
    expect(suggestAgentModelRole({ name: '测试工程师', role: '验收' })).toBe('reviewer');
    expect(suggestAgentModelRole({ name: '安全工程师', role: '鉴权与漏洞' })).toBe('reviewer');
    expect(suggestAgentModelRole({ name: '前端工程师', role: '页面' })).toBe('worker');
    expect(suggestAgentModelRole({ name: '运维工程师', role: '部署' })).toBe('worker');
  });
});

