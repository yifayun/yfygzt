import type { Machine, Project, Route, Task } from '../shared/types';
import { decideRoute, type RouterAvailability, type RouterMachine } from '../shared/router';
import type { Repo } from '../db/repo';
import type { HostRegistry } from './hosts';
import { listFiles } from '../host/git';

interface CacheEntry {
  fileCount: number;
  languages: number;
  at: number;
}

/** Computes the execution route for a task, with a short-lived repo profile cache. */
export class RouteService {
  private cache = new Map<string, CacheEntry>();

  constructor(
    private readonly repo: Repo,
    private readonly hosts: HostRegistry,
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
    const claude = Boolean(machine.capabilities.claudeVerified);
    const codex = Boolean(machine.capabilities.codexVerified);
    const providers = this.repo.listProviders().filter((provider) => provider.hasKey);
    return {
      mock: true,
      claude,
      codex,
      api: providers.length > 0,
      providerCount: providers.length,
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
      concurrency: machine.concurrency,
    };
  }

  async route(task: Task, project: Project, machine: Machine): Promise<Route> {
    const profile = await this.profileProject(project, machine);
    const runs = this.repo.listRuns(task.id);
    const failures = runs.filter((run) => run.status === 'failed').length;
    const decision = decideRoute({
      title: task.title,
      spec: task.spec,
      tags: task.tags.map((tag) => tag.name),
      project: profile,
      machine: this.routerMachine(machine),
      history: { attempts: runs.length, failures },
      available: this.availability(machine),
    });
    return decision;
  }

  invalidate(projectId: string): void {
    this.cache.delete(projectId);
  }
}
