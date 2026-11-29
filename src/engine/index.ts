import type { Route } from '../shared/types';
import { ApiRunner, type ApiProvider } from './api';
import { CliRunner } from './cli';
import { MockRunner } from './mock';
import type { Runner, Toolbox } from './types';
import { EngineError } from './types';

export function createRunner(
  route: Route,
  provider: ApiProvider | null,
  toolbox: Toolbox | null = null,
  preset: import('../shared/runtimes').RuntimePreset | null = null,
): Runner {
  if (route.runtime.startsWith('cli:')) {
    return new CliRunner(route.runtime, preset);
  }
  if (route.runtime === 'api:openai') {
    if (!provider) throw new EngineError('尚未配置模型 Provider', '请在「运行时 → 模型」里添加 OpenAI 兼容的 API Key');
    return new ApiRunner(provider, toolbox);
  }
  return new MockRunner();
}

export { MockRunner, CliRunner, ApiRunner, EngineError };
export type { Runner, RunContext, EngineResult, Toolbox } from './types';
export type { ApiProvider } from './api';
