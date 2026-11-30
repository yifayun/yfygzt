import type { Machine, Project, Route, RuntimeId, Task } from '../shared/types';
import {
  applyLlmDecision,
  decideRoute,
  type LlmDecision,
  type RouteInput,
  type RouterAvailability,
  type RouterMachine,
} from '../shared/router';
import { orderRuntimes } from '../shared/runtimes';
import { truncate } from '../shared/utils';
import type { Repo } from '../db/repo';
import type { SecretCodec } from './crypto';
import type { HostRegistry } from './hosts';
import { listFiles } from '../host/git';

interface CacheEntry {
  fileCount: number;
  languages: number;
  at: number;
}

/** Computes the execution route for a task, with a short-lived repo profile cache. */
export function pickDecisionProvider<T extends { id: string; hasKey: boolean }>(providers: T[], wanted?: string | null): T | null {
  const usable = providers.filter((provider) => provider.hasKey);
  return usable.find((provider) => provider.id === wanted) ?? usable[0] ?? null;
}

export class RouteService {
  private cache = new Map<string, CacheEntry>();

  constructor(
    private readonly repo: Repo,
    private readonly hosts: HostRegistry,
    private readonly secrets: SecretCodec,
  ) {}

  async profileProject(project: Project, machine: Machine): Promise<{ fileCount: number; languages: number }> {
    const cached = this.cache.get(project.id);
    if (cached && Date.now() - cached.at < 60_000) return cached;
    let files: string[] = [];
    try {
      const host = await this.hosts.get(machine.id);
      files = await listFiles(host, project.repoPath);
    } catch {
      files = [];
    }
    const languages = new Set(
      files
        .map((file) => file.split('.').pop()?.toLowerCase() ?? '')
        .filter((ext) => ext && ext.length <= 5),
    );
    const entry = { fileCount: files.length, languages: languages.size, at: Date.now() };
    this.cache.set(project.id, entry);
    return entry;
  }

  availability(machine: Machine): RouterAvailability {
    const detected = Object.keys(machine.capabilities.runtimes ?? {});
    const verified = machine.capabilities.verifiedRuntimes ?? [];
    const cliRuntimes = orderRuntimes(verified.filter((id) => detected.includes(id)));
    const providers = this.repo.listProviders().filter((provider) => provider.hasKey);
    return {
      mock: true,
      claude: cliRuntimes.includes('cli:claude'),
      codex: cliRuntimes.includes('cli:codex'),
      api: providers.length > 0,
      providerCount: providers.length,
      cliRuntimes,
    };
  }

  routerMachine(machine: Machine): RouterMachine {
    return {
      kind: machine.kind,
      git: Boolean(machine.capabilities.git),
      node: Boolean(machine.capabilities.node),
      claude: Boolean(machine.capabilities.claudeVerified),
      codex: Boolean(machine.capabilities.codexVerified),
      detectedClaude: Boolean(machine.capabilities.claude),
      detectedCodex: Boolean(machine.capabilities.codex),
      cliRuntimes: orderRuntimes(Object.keys(machine.capabilities.runtimes ?? {})),
      concurrency: machine.concurrency,
    };
  }

  async route(
    task: Task,
    project: Project,
    machine: Machine,
    options: { agentId?: string | null } = {},
  ): Promise<Route> {
    const profile = await this.profileProject(project, machine);
    // In local-CLI mode the CLI runs on this machine, so route against its runtimes.
    const localMachine =
      project.cliPlacement === 'local' ? (this.repo.listMachines().find((item) => item.kind === 'local') ?? null) : null;
    const routeMachine = localMachine ?? machine;
    const runs = this.repo.listRuns(task.id);
    const failures = runs.filter((run) => run.status === 'failed').length;
    const availability = this.availability(routeMachine);
    const agentId = options.agentId !== undefined ? options.agentId : task.agentId;
    const agent = agentId ? this.repo.getAgent(agentId) : null;
    const input: RouteInput = {
      title: task.title,
      spec: task.spec,
      tags: task.tags.map((tag) => tag.name),
      project: profile,
      machine: this.routerMachine(routeMachine),
      history: { attempts: runs.length, failures },
      available: availability,
      preferredRuntime: agent?.runtime ?? null,
      preferredThinking: agent?.thinking ?? null,
      preferredModel: agent?.model ?? null,
    };
    const decision = decideRoute(input);
    if (this.repo.getSettings().routerMode !== 'llm' || availability.providerCount === 0) {
      return decision;
    }

    const allowed: RuntimeId[] = ['mock', ...((availability.cliRuntimes ?? []) as RuntimeId[])];
    if (availability.api) allowed.push('api:openai');
    const uniqueAllowed = [...new Set(allowed)];

    try {
      const llm = await this.askDecisionModel(task, project, machine, input, decision, uniqueAllowed);
      return applyLlmDecision(decision, llm, uniqueAllowed);
    } catch {
      return { ...decision, decidedBy: 'heuristic', reasonCode: 'llm-failed', reason: '决策模型超时或返回异常，已回退到规则路由' };
    }
  }

  invalidate(projectId: string): void {
    this.cache.delete(projectId);
  }

  private decisionProvider() {
    return pickDecisionProvider(this.repo.listProviders(), this.repo.getSettings().routerProviderId);
  }

  private async askDecisionModel(
    task: Task,
    project: Project,
    machine: Machine,
    input: RouteInput,
    heuristic: Route,
    allowed: RuntimeId[],
  ): Promise<LlmDecision> {
    const provider = this.decisionProvider();
    if (!provider) throw new Error('no provider');
    const cipher = this.repo.getProviderSecret(provider.id);
    if (!cipher) throw new Error('no key');
    const apiKey = await this.secrets.decrypt(cipher);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const response = await fetch(`${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
        body: JSON.stringify({
          model: provider.model,
          temperature: 0,
          max_tokens: 220,
          messages: [
            {
              role: 'system',
              content: `你是「易付云工作台」的执行路由器。根据任务复杂度与机器能力，在可用执行器中选一个，并给出档位与思考强度。
可用执行器：${allowed.join(', ')}。
档位：light（面小、低风险）/ standard（中等）/ heavy（跨模块、高风险、需要规划与构建分离）。
只输出 JSON：{"tier":"light|standard|heavy","runtime":"<one of available>","thinking":"low|medium|high","splitPlanBuild":true|false,"aiReview":true|false,"reason":"一句中文理由"}`,
            },
            {
              role: 'user',
              content: `任务：${task.title}
需求：${truncate(task.spec, 2500)}
项目规模：${input.project.fileCount} 个文件 / ${input.project.languages} 种语言
机器：${machine.kind}${machine.kind === 'ssh' ? '（远端）' : ''}，git=${Boolean(input.machine?.git)}，CLI=${allowed.filter((item) => item.startsWith('cli')).join('|') || 'none'}
历史：${input.history.attempts} 次运行 / ${input.history.failures} 次失败
规则建议：${JSON.stringify({ tier: heuristic.tier, runtime: heuristic.runtime, score: heuristic.score })}`,
            },
          ],
        }),
      });
      if (!response.ok) throw new Error(`router model ${response.status}`);
      const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
      const content = payload.choices?.[0]?.message?.content ?? '';
      const match = content.match(/\{[\s\S]*\}/);
      if (!match) throw new Error('router model did not return JSON');
      return JSON.parse(match[0]) as LlmDecision;
    } finally {
      clearTimeout(timer);
    }
  }
}
