import type { Agent, Provider } from '../shared/types';
import type { ApiProvider } from '../engine';
import type { Repo } from '../db/repo';
import type { SecretCodec } from './crypto';

/** Picks the provider an agent should use (its own, else the first with a key). */
export async function resolveProvider(repo: Repo, secrets: SecretCodec, agent: Agent | null): Promise<ApiProvider | null> {
  const providers = repo.listProviders().filter((provider) => provider.hasKey);
  if (!providers.length) return null;
  const chosen = (agent?.providerId ? providers.find((provider) => provider.id === agent.providerId) : null) ?? providers[0]!;
  const cipher = repo.getProviderSecret(chosen.id);
  if (!cipher) return null;
  const apiKey = await secrets.decrypt(cipher);
  return { baseUrl: chosen.baseUrl, model: agent?.model ?? chosen.model, apiKey };
}

export interface ProviderTestResult {
  ok: boolean;
  model?: string;
  detail?: string;
  error?: string;
}

/** Minimal chat/completions probe for an OpenAI-compatible channel. */
export async function testProviderConnection(options: {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs?: number;
}): Promise<ProviderTestResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
  try {
    const response = await fetch(`${options.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
      signal: controller.signal,
      body: JSON.stringify({
        model: options.model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
      }),
    });
    const text = await response.text();
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}：${text.slice(0, 300)}` };
    return { ok: true, model: options.model, detail: text.slice(0, 200) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

export async function testStoredProvider(repo: Repo, secrets: SecretCodec, provider: Provider): Promise<ProviderTestResult> {
  const cipher = repo.getProviderSecret(provider.id);
  if (!cipher) return { ok: false, error: '这个渠道还没有配置 Key' };
  const apiKey = await secrets.decrypt(cipher);
  return testProviderConnection({ baseUrl: provider.baseUrl, model: provider.model, apiKey });
}

/** Local token usage rollup for the runtime / settings panels. */
export function summarizeUsage(repo: Repo): {
  totalTokens: number;
  taskCount: number;
  runCount: number;
  byAgent: { id: string; name: string; tokens: number }[];
} {
  const agents = repo.listAgents();
  const tasks = repo.listTasks({ limit: 5000 });
  const byAgent = new Map<string, number>();
  let totalTokens = 0;
  let runCount = 0;
  for (const task of tasks) {
    totalTokens += task.tokens || 0;
    if (task.agentId) byAgent.set(task.agentId, (byAgent.get(task.agentId) ?? 0) + (task.tokens || 0));
    runCount += repo.listRuns(task.id).length;
  }
  return {
    totalTokens,
    taskCount: tasks.length,
    runCount,
    byAgent: agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      tokens: byAgent.get(agent.id) ?? 0,
    })),
  };
}
