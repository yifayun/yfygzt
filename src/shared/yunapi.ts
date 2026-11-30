/** Built-in Yunapi relay (OpenAI-compatible). One key unlocks many models. */
export const YUNAPI = {
  id: 'prov_yunapi',
  name: 'Yunapi',
  baseUrl: 'https://api.yunapi.sbs/v1',
  siteUrl: 'https://api.yunapi.sbs',
  defaultModel: 'gpt-4o-mini',
} as const;

/** True when the base URL points at the built-in Yunapi relay. */
export function isYunapiBaseUrl(baseUrl: string | null | undefined): boolean {
  if (!baseUrl) return false;
  const normalized = baseUrl.trim().replace(/\/+$/, '').toLowerCase();
  return normalized === YUNAPI.baseUrl || normalized === 'https://api.yunapi.sbs';
}

/** Find the existing Yunapi channel among providers (fixed id or matching base URL). */
export function findYunapiProvider<T extends { id: string; baseUrl: string }>(providers: T[]): T | null {
  return providers.find((provider) => provider.id === YUNAPI.id || isYunapiBaseUrl(provider.baseUrl)) ?? null;
}

/** Suggest a model tier label for an agent when splitting Yunapi models across the team. */
export function suggestAgentModelRole(agent: { name: string; role?: string | null }): 'chief' | 'reviewer' | 'worker' {
  const text = `${agent.name} ${agent.role ?? ''}`;
  if (/总管|chief|orchestr|决策|路由|架构/i.test(text)) return 'chief';
  if (/评审|review|测试|qa|验收|安全|security/i.test(text)) return 'reviewer';
  return 'worker';
}
