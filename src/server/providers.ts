import type { Agent } from '../shared/types';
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
