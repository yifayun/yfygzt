import path from 'node:path';
import { nanoid } from 'nanoid';
import type { Agent, ChangesMeta, Machine, Phase, Project, ProjectRepo, Route, Run, RunRepo, Task } from '../shared/types';
import { transition, type TaskAction } from '../shared/state-machine';
import { slugify } from '../shared/utils';
import type { Repo } from '../db/repo';
import type { EventBus } from './events';
import type { HostRegistry } from './hosts';
import type { SecretCodec } from './crypto';
import { RouteService } from './route-service';
import { createRunner, type ApiProvider } from '../engine';
import { EngineError } from '../engine/types';
import {
  addWorktree,
  commitAll,
  currentSha,
  deleteBranch,
  diffMeta,
  diffPatch,
  isRepo,
  mergeBranch,
  removeWorktree,
  restorePathFromCommit,
  snapshotMeta,
  snapshotPatch,
} from '../host/git';
import { llmReview, mockReview, renderReview } from './review';
import { resolveProvider } from './providers';
import { buildMcpToolbox } from './mcp-client';
import { effectivePreset } from './runtime-config';
import { ensureLocalClone, localClonePath, pushBranch, sshCommand } from './local-clone';
import { parse as parseYaml } from 'yaml';
import { HostError, type Host } from '../host/types';

type JobMode = 'plan' | 'build' | 'merge';

interface Job {
  taskId: string;
  mode: JobMode;
  feedback?: string;
}

interface ActiveRun {
  taskId: string;
  machineId: string;
  controller: AbortController;
}

export interface OrchestratorDeps {
  repo: Repo;
  bus: EventBus;
  hosts: HostRegistry;
  secrets: SecretCodec;
  dataDir: string;
}

/** Owns the queue, execution slots, run lifecycle and every phase transition. */
export class Orchestrator {
  private queue: Job[] = [];
  private active = new Map<string, ActiveRun>();
  private used = new Map<string, number>();
  private routeService: RouteService;
  private closed = false;
  /** Merges are serialized per project: two agents never merge into the base branch at once. */
  private mergeChains = new Map<string, Promise<void>>();

  constructor(private readonly deps: OrchestratorDeps) {
    this.routeService = new RouteService(deps.repo, deps.hosts, deps.secrets);
  }

  // ------------------------------------------------------------------ public

  async start(taskId: string, options: { mode: 'plan' | 'run'; agentId?: string | null; route?: Route | null; machineId?: string | null }): Promise<Task> {
    const task = this.requireTask(taskId);
    const boundAgent = task.agentId ? this.deps.repo.getAgent(task.agentId) : null;
    if (boundAgent && boundAgent.quotaRemaining != null && boundAgent.quotaRemaining <= 0 && (!boundAgent.quotaResetAt || boundAgent.quotaResetAt > Date.now())) {
      throw new HostError('Agent 配额已用尽', `${boundAgent.name} 剩余配额为 0${boundAgent.quotaNote ? `（${boundAgent.quotaNote}）` : ''}；请更新配额或更换 Agent`);
    }
    if (task.phase === 'queued' || task.phase === 'planning' || task.phase === 'building') {
      throw new HostError('任务正在运行中');
    }
    const project = this.requireProject(task.projectId);
    const machineId = options.machineId ?? task.machineId ?? project.machineId;
    const machine = this.requireMachine(machineId);
    const agent = this.resolveAgent(options.agentId ?? task.agentId);
    const route =
      options.route ?? (await this.routeService.route(task, project, machine, { agentId: agent?.id ?? null }));

    const moved = this.apply(task, options.mode === 'plan' ? 'start-plan' : 'start-run');
    const updated = this.deps.repo.updateTask(taskId, {
      phase: moved.phase,
      gate: null,
      gateSince: null,
      machineId: machine.id,
      agentId: agent?.id ?? null,
      route,
      lastError: null,
    });
    this.publishTask(updated);
    this.enqueue({ taskId, mode: options.mode === 'plan' ? 'plan' : 'build' });
    this.pump();
    return updated;
  }

  async confirm(taskId: string): Promise<Task> {
    const task = this.requireTask(taskId);
    const plan = this.deps.repo.latestArtifact(taskId, 'plan');
    const moved = this.apply(task, 'confirm', { hasPlan: Boolean(plan), hasChanges: false });
    const updated = this.deps.repo.updateTask(taskId, { phase: moved.phase, gate: null, gateSince: null });
    this.addSystemMessage(taskId, 'notice', 'plan.confirmed');
    this.publishTask(updated);
    this.enqueue({ taskId, mode: 'build' });
    this.pump();
    return updated;
  }

  async revisePlan(taskId: string, feedback: string): Promise<Task> {
    const task = this.requireTask(taskId);
    const moved = this.apply(task, 'request-plan-changes');
    const updated = this.deps.repo.updateTask(taskId, { phase: moved.phase, gate: null, gateSince: null });
    this.publishTask(updated);
    this.enqueue({ taskId, mode: 'plan', feedback });
    this.pump();
    return updated;
  }

  private repoConfig(task: Task, project: Project): { repoPath: string; baseBranch: string; remoteUrl: string | null } {
    const repos = this.deps.repo.listProjectRepos(project.id);
    const chosen = repos.find((item) => item.id === task.repoId) ?? repos.find((item) => item.isPrimary);
    return chosen
      ? { repoPath: chosen.repoPath, baseBranch: chosen.baseBranch, remoteUrl: chosen.remoteUrl }
      : { repoPath: project.repoPath, baseBranch: project.baseBranch, remoteUrl: project.remoteUrl };
  }

  /** Read orca.yaml / .orca.yaml setup commands and worktree include patterns. */
  private async readWorktreeConfig(host: Awaited<ReturnType<HostRegistry['get']>>, repoPath: string): Promise<{ setup: string[]; include: string[]; hooks: { onStart: string[]; onComplete: string[]; onFailure: string[] } }> {
    for (const name of ['orca.yaml', '.orca.yaml']) {
      const file = host.join(repoPath, name);
      if (!(await host.exists(file))) continue;
      try {
        const text = (await host.readFile(file)).toString('utf8');
        const data = (parseYaml(text) ?? {}) as { setup?: unknown; worktreeinclude?: unknown; hooks?: { onStart?: unknown; onComplete?: unknown; onFailure?: unknown } };
        const asList = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : typeof value === 'string' ? [value] : []);
        return {
          setup: asList(data.setup),
          include: asList(data.worktreeinclude),
          hooks: { onStart: asList(data.hooks?.onStart), onComplete: asList(data.hooks?.onComplete), onFailure: asList(data.hooks?.onFailure) },
        };
      } catch {
        return { setup: [], include: [], hooks: { onStart: [], onComplete: [], onFailure: [] } };
      }
    }
    return { setup: [], include: [], hooks: { onStart: [], onComplete: [], onFailure: [] } };
  }

  private async applyWorktreeConfig(
    host: Awaited<ReturnType<HostRegistry['get']>>,
    sourceRepo: string,
    worktree: string,
    emit: (type: 'thinking' | 'text' | 'tool' | 'log' | 'usage', payload: Record<string, unknown>) => void,
  ): Promise<void> {
    const config = await this.readWorktreeConfig(host, sourceRepo);
    for (const rel of config.include) {
      const normalized = rel.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!normalized || normalized.split('/').includes('..')) continue;
      const source = host.join(sourceRepo, normalized);
      if (!(await host.exists(source))) continue;
      const stat = await host.stat(source);
      if (!stat?.isFile) continue;
      const target = host.join(worktree, normalized);
      const parent = target.slice(0, Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\')));
      if (parent && parent.length > worktree.length) await host.mkdirp(parent);
      await host.writeFile(target, await host.readFile(source));
      emit('log', { text: `worktreeinclude: ${normalized}` });
    }
    for (const command of config.setup) {
      emit('log', { text: `setup: ${command}` });
      try {
        const result = await host.execShell(command, { cwd: worktree, timeoutMs: 180_000 });
        if (result.stdout.trim()) emit('log', { text: result.stdout.trim().slice(-1200) });
        if (result.code !== 0) emit('log', { text: `setup exited ${result.code}: ${(result.stderr || result.stdout).trim().slice(-1200)}` });
      } catch (error) {
        emit('log', { text: `setup failed: ${error instanceof Error ? error.message : String(error)}` });
      }
    }
  }

  private async runWorktreeHooks(
    host: Awaited<ReturnType<HostRegistry['get']>>,
    sourceRepo: string,
    worktree: string,
    phase: 'onStart' | 'onComplete' | 'onFailure',
    emit: (type: 'thinking' | 'text' | 'tool' | 'log' | 'usage', payload: Record<string, unknown>) => void,
  ): Promise<void> {
    const config = await this.readWorktreeConfig(host, sourceRepo);
    for (const command of config.hooks[phase]) {
      emit('log', { text: `hook ${phase}: ${command}` });
      try {
        const result = await host.execShell(command, { cwd: worktree, timeoutMs: 300_000 });
        if (result.stdout.trim()) emit('log', { text: result.stdout.trim().slice(-1500) });
        if (result.code !== 0) {
          const message = `hook ${phase} exited ${result.code}: ${(result.stderr || result.stdout).trim().slice(-800)}`;
          if (phase === 'onStart') throw new EngineError('onStart hook 失败', message);
          emit('log', { text: message });
        }
      } catch (error) {
        if (error instanceof EngineError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        if (phase === 'onStart') throw new EngineError('onStart hook 失败', message);
        emit('log', { text: `hook ${phase} failed: ${message}` });
      }
    }
  }

  private async worktreeContext(taskId: string): Promise<{ host: Awaited<ReturnType<HostRegistry['get']>>; worktree: string; run: Run; repos: RunRepo[] | null }> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    const machine = this.requireMachine(task.machineId ?? project.machineId);
    const run = [...this.deps.repo.listRuns(taskId)].reverse().find((item) => item.worktree && item.kind !== 'merge');
    if (!run?.worktree) throw new HostError('还没有构建结果', '先完成一次构建再操作 worktree');
    const host =
      project.cliPlacement === 'local'
        ? await this.deps.hosts.get((this.deps.repo.listMachines().find((item) => item.kind === 'local') ?? machine).id)
        : await this.deps.hosts.get(machine.id);
    return { host, worktree: run.worktree, run, repos: run.repos ?? null };
  }

  private safeRelativePath(rel: string): string {
    const normalized = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized.split('/').some((segment) => segment === '..' || segment === '')) {
      throw new HostError('非法文件路径', rel);
    }
    return normalized;
  }

  async listWorktreeFiles(taskId: string): Promise<{ worktree: string; files: string[] }> {
    const { host, worktree, repos } = await this.worktreeContext(taskId);
    const roots = repos?.length ? repos.map((item) => ({ root: item.worktree, prefix: `${item.name}/` })) : [{ root: worktree, prefix: '' }];
    const files: string[] = [];
    for (const item of roots) {
      const result = await host.exec(['git', '-c', 'core.quotepath=false', '-C', item.root, 'ls-files', '--cached', '--others', '--exclude-standard'], { timeoutMs: 60_000 });
      if (result.code !== 0) throw new HostError('读取文件列表失败', (result.stderr || result.stdout).trim().slice(0, 500));
      for (const line of result.stdout.split(/\r?\n/)) {
        const file = line.trim();
        if (file) files.push(`${item.prefix}${file}`);
      }
    }
    return { worktree, files: [...new Set(files)].sort().slice(0, 5000) };
  }

  async readWorktreeFile(taskId: string, rel: string): Promise<{ path: string; content: string; base64: boolean; truncated: boolean; size: number; mime: string }> {
    const { host, worktree, repos } = await this.worktreeContext(taskId);
    let relative = this.safeRelativePath(rel);
    let base = worktree;
    if (repos?.length) {
      const [head, ...rest] = relative.split('/');
      const target = repos.find((item) => item.name === head || item.repoId === head);
      if (!target || !rest.length) throw new HostError('请选择仓库内的文件', rel);
      base = target.worktree;
      relative = rest.join('/');
    }
    const full = host.join(base, relative);
    const stat = await host.stat(full);
    if (!stat) throw new HostError('文件不存在', relative);
    if (stat.isDirectory) throw new HostError('这是一个目录', relative);
    const buffer = await host.readFile(full);
    const extension = relative.split('.').pop()?.toLowerCase() ?? '';
    const mimeMap: Record<string, string> = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
      pdf: 'application/pdf', md: 'text/markdown', json: 'application/json', ts: 'text/typescript', tsx: 'text/typescript', js: 'text/javascript',
      css: 'text/css', html: 'text/html', yml: 'text/yaml', yaml: 'text/yaml', toml: 'text/toml',
    };
    const binary = buffer.includes(0) || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'ico'].includes(extension);
    const limited = buffer.subarray(0, 1024 * 1024);
    return {
      path: relative,
      content: binary ? limited.toString('base64') : limited.toString('utf8'),
      base64: binary,
      truncated: buffer.length > limited.length,
      size: buffer.length,
      mime: mimeMap[extension] ?? (binary ? 'application/octet-stream' : 'text/plain'),
    };
  }

  async writeWorktreeFile(taskId: string, rel: string, content: string): Promise<{ path: string; size: number }> {
    const { host, worktree, repos } = await this.worktreeContext(taskId);
    let relative = this.safeRelativePath(rel);
    let base = worktree;
    if (repos?.length) {
      const [head, ...rest] = relative.split('/');
      const target = repos.find((item) => item.name === head || item.repoId === head);
      if (!target || !rest.length) throw new HostError('请选择仓库内的文件', rel);
      base = target.worktree;
      relative = rest.join('/');
    }
    const full = host.join(base, relative);
    const parent = full.slice(0, Math.max(full.lastIndexOf('/'), full.lastIndexOf('\\')));
    if (parent && parent.length > worktree.length) await host.mkdirp(parent);
    await host.writeFile(full, content);
    return { path: relative, size: Buffer.byteLength(content) };
  }

  async listCheckpoints(taskId: string): Promise<{ id: string; sha: string; message: string; createdAt: number; repos?: string[] }[]> {
    const { host, worktree, repos } = await this.worktreeContext(taskId);
    if (repos?.length) {
      const merged = new Map<string, { id: string; sha: string; message: string; createdAt: number; repos: string[] }>();
      for (const item of repos) {
        const listing = await host.exec(
          ['git', '-C', item.worktree, 'for-each-ref', '--format=%(refname)|%(objectname)|%(committerdate:unix)|%(subject)', `refs/yfy/checkpoints/${taskId}/${item.repoId}/`],
          { timeoutMs: 30_000 },
        );
        if (listing.code !== 0) continue;
        for (const line of listing.stdout.split(/\r?\n/)) {
          const [ref, sha, date, ...message] = line.trim().split('|');
          if (!ref) continue;
          const id = ref.split('/').pop() ?? '';
          if (!id) continue;
          const existing = merged.get(id);
          if (existing) {
            existing.createdAt = Math.max(existing.createdAt, Number(date ?? 0) * 1000);
            existing.message = message.join('|') || existing.message;
            existing.repos.push(item.name);
          } else {
            merged.set(id, { id, sha: sha ?? '', message: message.join('|'), createdAt: Number(date ?? 0) * 1000, repos: [item.name] });
          }
        }
      }
      return [...merged.values()].sort((a, b) => b.createdAt - a.createdAt);
    }
    const result = await host.exec(
      ['git', '-C', worktree, 'for-each-ref', '--format=%(refname)|%(objectname)|%(committerdate:unix)|%(subject)', `refs/yfy/checkpoints/${taskId}/`],
      { timeoutMs: 30_000 },
    );
    if (result.code !== 0) return [];
    return result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [ref, sha, date, ...message] = line.split('|');
        return {
          id: (ref ?? '').split('/').pop() ?? '',
          sha: sha ?? '',
          message: message.join('|'),
          createdAt: Number(date ?? 0) * 1000,
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async createCheckpoint(taskId: string, message: string): Promise<{ id: string; sha: string; message: string; createdAt: number; repos?: string[] }> {
    const { host, worktree, repos } = await this.worktreeContext(taskId);
    if (repos?.length) {
      const id = `${Date.now()}`;
      const shas: string[] = [];
      for (const item of repos) {
        await host.exec(['git', '-C', item.worktree, 'add', '-A'], { timeoutMs: 60_000 });
        const tree = await host.exec(['git', '-C', item.worktree, 'write-tree'], { timeoutMs: 60_000 });
        if (tree.code !== 0) throw new HostError(`创建 ${item.name} 检查点失败`, (tree.stderr || tree.stdout).trim().slice(0, 500));
        const commit = await host.exec(
          ['git', '-C', item.worktree, '-c', 'user.name=YFY Agent', '-c', 'user.email=agent@yfy.local', 'commit-tree', tree.stdout.trim(), '-p', 'HEAD', '-m', message],
          { timeoutMs: 60_000 },
        );
        if (commit.code !== 0) throw new HostError(`创建 ${item.name} 检查点失败`, (commit.stderr || commit.stdout).trim().slice(0, 500));
        const sha = commit.stdout.trim();
        const update = await host.exec(['git', '-C', item.worktree, 'update-ref', `refs/yfy/checkpoints/${taskId}/${item.repoId}/${id}`, sha], { timeoutMs: 30_000 });
        if (update.code !== 0) throw new HostError(`保存 ${item.name} 检查点失败`, (update.stderr || update.stdout).trim().slice(0, 500));
        shas.push(sha);
      }
      return { id, sha: shas[0] ?? '', message, createdAt: Date.now(), repos: repos.map((item) => item.name) };
    }
    await host.exec(['git', '-C', worktree, 'add', '-A'], { timeoutMs: 60_000 });
    const tree = await host.exec(['git', '-C', worktree, 'write-tree'], { timeoutMs: 60_000 });
    if (tree.code !== 0) throw new HostError('创建检查点失败', (tree.stderr || tree.stdout).trim().slice(0, 500));
    const commit = await host.exec(
      ['git', '-C', worktree, '-c', 'user.name=YFY Agent', '-c', 'user.email=agent@yfy.local', 'commit-tree', tree.stdout.trim(), '-p', 'HEAD', '-m', message],
      { timeoutMs: 60_000 },
    );
    if (commit.code !== 0) throw new HostError('创建检查点失败', (commit.stderr || commit.stdout).trim().slice(0, 500));
    const sha = commit.stdout.trim();
    const id = `${Date.now()}`;
    const ref = `refs/yfy/checkpoints/${taskId}/${id}`;
    const update = await host.exec(['git', '-C', worktree, 'update-ref', ref, sha], { timeoutMs: 30_000 });
    if (update.code !== 0) throw new HostError('保存检查点失败', (update.stderr || update.stdout).trim().slice(0, 500));
    return { id, sha, message, createdAt: Date.now() };
  }

  async restoreCheckpoint(taskId: string, id: string): Promise<{ headSha: string }> {
    const ctx = await this.worktreeContext(taskId);
    const { host, worktree, run } = ctx;
    if (ctx.repos?.length) {
      let headSha = run.headSha ?? '';
      const updatedRepos = [...ctx.repos];
      for (const item of updatedRepos) {
        const ref = `refs/yfy/checkpoints/${taskId}/${item.repoId}/${id}`;
        const resolved = await host.exec(['git', '-C', item.worktree, 'rev-parse', ref], { timeoutMs: 30_000 });
        if (resolved.code !== 0) throw new HostError('检查点不存在', item.name);
        const sha = resolved.stdout.trim();
        const reset = await host.exec(['git', '-C', item.worktree, 'reset', '--hard', sha], { timeoutMs: 120_000 });
        if (reset.code !== 0) throw new HostError(`回滚 ${item.name} 失败`, (reset.stderr || reset.stdout).trim().slice(0, 500));
        item.headSha = await currentSha(host, item.worktree, 'HEAD');
        headSha = item.headSha;
      }
      this.deps.repo.updateRun(run.id, { headSha, repos: updatedRepos });
      return { headSha };
    }
    const checkpoints = await this.listCheckpoints(taskId);
    const checkpoint = checkpoints.find((item) => item.id === id || item.sha === id);
    if (!checkpoint) throw new HostError('检查点不存在');
    const reset = await host.exec(['git', '-C', worktree, 'reset', '--hard', checkpoint.sha], { timeoutMs: 120_000 });
    if (reset.code !== 0) throw new HostError('回滚失败', (reset.stderr || reset.stdout).trim().slice(0, 500));
    const headSha = await currentSha(host, worktree, 'HEAD');
    this.deps.repo.updateRun(run.id, { headSha });
    return { headSha };
  }

  /**
   * Resolves a checkpoint id (or sha) to the repo directories it covers, so the
   * diff/restore helpers know which worktree each path belongs to.
   */
  private async checkpointTargets(taskId: string, id: string): Promise<{ host: Host; items: { name: string | null; repoId: string | null; dir: string; sha: string }[] }> {
    const { host, worktree, repos } = await this.worktreeContext(taskId);
    if (repos?.length) {
      const items: { name: string | null; repoId: string | null; dir: string; sha: string }[] = [];
      for (const item of repos) {
        const resolved = await host.exec(['git', '-C', item.worktree, 'rev-parse', `refs/yfy/checkpoints/${taskId}/${item.repoId}/${id}`], { timeoutMs: 30_000 });
        if (resolved.code !== 0) throw new HostError('检查点不存在', item.name);
        items.push({ name: item.name, repoId: item.repoId, dir: item.worktree, sha: resolved.stdout.trim() });
      }
      return { host, items };
    }
    const checkpoints = await this.listCheckpoints(taskId);
    const checkpoint = checkpoints.find((item) => item.id === id || item.sha === id);
    if (!checkpoint) throw new HostError('检查点不存在');
    return { host, items: [{ name: null, repoId: null, dir: worktree, sha: checkpoint.sha }] };
  }

  /** Splits `repoName/path` into its repo directory and the repo-relative path. */
  private splitCheckpointPath(items: { name: string | null; repoId: string | null; dir: string; sha: string }[], rel: string) {
    if (items.length === 1 && !items[0].name) return { item: items[0], path: this.safeRelativePath(rel) };
    const [head, ...rest] = rel.split('/');
    const item = items.find((entry) => entry.name === head || entry.repoId === head);
    if (!item) throw new HostError('请选择仓库内的文件', rel);
    return { item, path: this.safeRelativePath(rest.join('/')) };
  }

  async checkpointDiff(taskId: string, id: string, file?: string, repo?: string): Promise<{ patch: string; truncated: boolean; meta: ChangesMeta; file: string | null }> {
    const { host, items } = await this.checkpointTargets(taskId, id);
    if (items.length > 1) {
      const target = repo ? items.find((item) => item.name === repo || item.repoId === repo) : undefined;
      if (!target) {
        const metas = await Promise.all(items.map(async (item) => ({ item, meta: await snapshotMeta(host, item.dir, item.sha) })));
        const all = metas.flatMap(({ item, meta }) => meta.files.map((entry) => ({ ...entry, path: `${item.name}/${entry.path}` })));
        all.sort((a, b) => a.path.localeCompare(b.path));
        const meta: ChangesMeta = {
          baseSha: metas[0]?.meta.baseSha ?? '',
          headSha: 'WORKTREE',
          files: all.slice(0, 2000),
          additions: metas.reduce((sum, entry) => sum + entry.meta.additions, 0),
          deletions: metas.reduce((sum, entry) => sum + entry.meta.deletions, 0),
          truncated: all.length > 2000 || metas.some((entry) => entry.meta.truncated),
          repos: metas.map(({ item, meta }) => ({
            name: item.name ?? '',
            repoId: item.repoId ?? '',
            baseSha: meta.baseSha,
            headSha: 'WORKTREE',
            files: meta.files,
            additions: meta.additions,
            deletions: meta.deletions,
          })),
        };
        return { patch: '', truncated: meta.truncated, meta, file: null };
      }
      const prefix = `${target.name}/`;
      const relative = file ? this.safeRelativePath(file.startsWith(prefix) ? file.slice(prefix.length) : file) : undefined;
      const patch = await snapshotPatch(host, target.dir, target.sha, relative);
      const truncated = patch.length > 400_000;
      const meta = await snapshotMeta(host, target.dir, target.sha);
      return {
        patch: truncated ? patch.slice(0, 400_000) : patch,
        truncated,
        meta: { ...meta, files: meta.files.map((entry) => ({ ...entry, path: `${target.name}/${entry.path}` })) },
        file: relative ?? null,
      };
    }
    const item = items[0];
    const relative = file ? this.safeRelativePath(file) : undefined;
    const [patch, meta] = await Promise.all([snapshotPatch(host, item.dir, item.sha, relative), snapshotMeta(host, item.dir, item.sha)]);
    const truncated = patch.length > 400_000;
    return { patch: truncated ? patch.slice(0, 400_000) : patch, truncated, meta, file: relative ?? null };
  }

  /** Rolls one file back to how it looked at the checkpoint (or deletes it if new). */
  async restoreCheckpointFile(taskId: string, id: string, file: string): Promise<{ path: string; action: 'restored' | 'removed' }> {
    const { host, items } = await this.checkpointTargets(taskId, id);
    const { item, path } = this.splitCheckpointPath(items, file);
    const action = await restorePathFromCommit(host, item.dir, item.sha, path);
    return { path: item.name ? `${item.name}/${path}` : path, action };
  }

  /** Rewrite the build commit message (the agent commit is local to the worktree). */
  async amendCommitMessage(taskId: string, message: string): Promise<{ headSha: string; branch: string }> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    const machine = this.requireMachine(task.machineId ?? project.machineId);
    const run = [...this.deps.repo.listRuns(taskId)].reverse().find((item) => item.worktree && item.kind !== 'merge');
    if (!run?.worktree) throw new HostError('还没有构建结果', '先完成一次构建再修改提交信息');
    const host =
      project.cliPlacement === 'local'
        ? await this.deps.hosts.get((this.deps.repo.listMachines().find((item) => item.kind === 'local') ?? machine).id)
        : await this.deps.hosts.get(machine.id);
    if (run.repos?.length) {
      let headSha = run.headSha ?? '';
      const updatedRepos = [...run.repos];
      for (const item of updatedRepos) {
        const amended = await host.exec(
          ['git', '-C', item.worktree, '-c', 'user.name=YFY Agent', '-c', 'user.email=agent@yfy.local', 'commit', '--amend', '--allow-empty', '-m', message, '--no-verify'],
          { timeoutMs: 60_000 },
        );
        if (amended.code !== 0) throw new HostError(`修改 ${item.name} 提交信息失败`, (amended.stderr || amended.stdout).trim().slice(0, 800));
        item.headSha = await currentSha(host, item.worktree, 'HEAD');
        headSha = item.headSha;
      }
      this.deps.repo.updateRun(run.id, { headSha, repos: updatedRepos });
      return { headSha, branch: run.branch ?? this.branchFor(task) };
    }
    const result = await host.exec(
      ['git', '-C', run.worktree, '-c', 'user.name=YFY Agent', '-c', 'user.email=agent@yfy.local', 'commit', '--amend', '--allow-empty', '-m', message, '--no-verify'],
      { timeoutMs: 60_000 },
    );
    if (result.code !== 0) throw new HostError('修改提交信息失败', (result.stderr || result.stdout).trim().slice(0, 800));
    const headSha = await currentSha(host, run.worktree, 'HEAD');
    this.deps.repo.updateRun(run.id, { headSha });
    return { headSha, branch: run.branch ?? this.branchFor(task) };
  }

  /** Resolve the origin URL (project config first, then the repo itself). */
  async taskRemoteUrl(taskId: string): Promise<string | null> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    const config = this.repoConfig(task, project);
    if (config.remoteUrl) return config.remoteUrl;
    if (project.remoteUrl) return project.remoteUrl;
    const machine = this.requireMachine(task.machineId ?? project.machineId);
    const host = await this.deps.hosts.get(machine.id);
    const result = await host.exec(['git', '-C', config.repoPath, 'remote', 'get-url', 'origin'], { timeoutMs: 30_000 });
    return result.code === 0 ? result.stdout.trim() || null : null;
  }

  /** Push the task branch to origin so it can be reviewed or opened as a PR. */
  async pushTaskBranch(taskId: string): Promise<{ branch: string; output: string }> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    const machine = this.requireMachine(task.machineId ?? project.machineId);
    const run = [...this.deps.repo.listRuns(taskId)].reverse().find((item) => item.kind === 'build' && item.branch);
    const branch = run?.branch ?? this.branchFor(task);
    const host = await this.deps.hosts.get(machine.id);
    if (run?.repos?.length) {
      const outputs: string[] = [];
      for (const item of run.repos) {
        const pushed = await host.exec(['git', '-C', item.repoPath, 'push', 'origin', `${branch}:${branch}`], { timeoutMs: 300_000 });
        if (pushed.code !== 0) throw new HostError(`推送 ${item.name} 失败`, (pushed.stderr || pushed.stdout).trim().slice(0, 800));
        outputs.push(`${item.name}: ok`);
      }
      return { branch, output: outputs.join('\n') };
    }
    let result;
    if (project.cliPlacement === 'local') {
      const worktree = run?.worktree;
      if (!worktree) throw new HostError('还没有可推送的构建', '先完成一次构建');
      const command = machine.kind === 'ssh' ? sshCommand(machine, this.deps.dataDir) : null;
      if (machine.kind === 'ssh' && !command) throw new HostError('推送需要 SSH 密钥登录');
      result = await host.exec(['git', '-C', worktree, 'push', 'origin', `HEAD:refs/heads/${branch}`], {
        env: command ? { GIT_SSH_COMMAND: command } : {},
        timeoutMs: 300_000,
      });
    } else {
      result = await host.exec(['git', '-C', this.repoConfig(task, project).repoPath, 'push', 'origin', `${branch}:${branch}`], { timeoutMs: 300_000 });
    }
    if (result.code !== 0) {
      throw new HostError('推送分支失败', (result.stderr || result.stdout).trim().slice(0, 800));
    }

    return { branch, output: (result.stderr || result.stdout).trim().slice(0, 800) };
  }

  async requestChanges(taskId: string, feedback: string): Promise<Task> {
    const task = this.requireTask(taskId);
    const changes = this.deps.repo.latestArtifact(taskId, 'changes');
    const moved = this.apply(task, 'request-changes', { hasPlan: true, hasChanges: Boolean(changes) });
    const updated = this.deps.repo.updateTask(taskId, { phase: moved.phase, gate: null, gateSince: null });
    this.publishTask(updated);
    this.enqueue({ taskId, mode: 'build', feedback });
    this.pump();
    return updated;
  }

  async complete(taskId: string, options: { merge: boolean }): Promise<Task> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    const branch = this.branchFor(task);
    const hasBuild = Boolean(this.deps.repo.latestArtifact(taskId, 'changes'));

    if (options.merge && hasBuild && task.phase === 'review') {
      const updated = this.deps.repo.updateTask(taskId, { gate: null, gateSince: null });
      this.publishTask(updated);
      this.enqueue({ taskId, mode: 'merge' });
      this.pump();
      return updated;
    }

    const moved = this.apply(task, 'complete', { hasPlan: true, hasChanges: hasBuild });
    const done = this.deps.repo.updateTask(taskId, { phase: moved.phase, gate: null, gateSince: null, reviewing: false });
    this.deps.repo.addNotification({ kind: 'done', title: done.title, body: 'done', taskId });
    this.addSystemMessage(taskId, 'notice', 'task.done');
    this.publishTask(done);
    this.deps.bus.publish({ type: 'notification', taskId, payload: { kind: 'done', title: done.title } });
    return done;
  }

  /** Runs an independent review over the current gate's artifact. */
  async review(taskId: string, reviewerAgentId?: string | null, options: { autoRevise?: boolean } = {}): Promise<Task> {
    const repo = this.deps.repo;
    const task = this.requireTask(taskId);
    if (task.phase !== 'confirm' && task.phase !== 'review') {
      throw new HostError('只有待确认或待验收的任务可以复审');
    }
    const project = this.requireProject(task.projectId);
    const machine = this.requireMachine(task.machineId ?? project.machineId);
    const gate: 'plan' | 'changes' = task.phase === 'confirm' ? 'plan' : 'changes';
    const plan = gate === 'plan' ? (repo.latestArtifact(taskId, 'plan')?.content ?? null) : null;
    const changeArtifact = gate === 'changes' ? repo.latestArtifact(taskId, 'changes') : null;
    const changes = (changeArtifact?.meta as ChangesMeta | null) ?? null;

    const pool = repo.listAgents().filter((agent) => agent.id !== task.agentId);
    const reviewer =
      (reviewerAgentId ? repo.getAgent(reviewerAgentId) : null) ??
      pool.find((agent) => /评审|review/i.test(agent.name + agent.role)) ??
      pool[0] ??
      null;

    const reviewingTask = repo.updateTask(taskId, { reviewing: true });
    this.publishTask(reviewingTask);

    try {
      let patch: string | null = null;
      if (gate === 'changes' && changes) {
        const host = await this.deps.hosts.get(machine.id);
        patch = await diffPatch(host, project.repoPath, changes.baseSha, changes.headSha).catch(() => null);
      }
      const provider = reviewer?.runtime === 'api:openai' ? await this.providerFor(reviewer) : null;
      const result = provider
        ? await llmReview({ task, project, gate, plan, changes, patch, reviewer, provider })
        : mockReview({ task, gate, plan, changes, patch, reviewer });

      const artifact = repo.addArtifact({
        taskId,
        runId: `review_${Date.now()}`,
        kind: 'verification',
        title: 'Review',
        content: renderReview(result, { task, gate, at: Date.now() }),
        meta: {
          gate,
          verdict: result.verdict,
          source: result.source,
          reviewer: result.reviewer,
          reviewerAgentId: reviewer?.id ?? null,
          findings: result.findings.length,
        },
      });
      repo.addMessage({ scope: 'task', taskId, role: 'system', kind: 'plan-chip', content: 'review.ready', meta: { artifactId: artifact.id, gate, verdict: result.verdict } });
      const updated = repo.updateTask(taskId, { reviewing: false });
      this.publishTask(updated);
      this.notify('info', updated.title, 'review.ready', taskId);
      if (options.autoRevise && result.verdict !== 'pass') {
        const feedback = [result.verdict === 'revise' ? '评审要求修改：' : '评审有异议：', ...(result.findings ?? []).map((finding) => `- ${String(finding)}`)].join('\n');
        if (gate === 'plan') {
          await this.revisePlan(taskId, feedback).catch(() => undefined);
        } else {
          await this.requestChanges(taskId, feedback).catch(() => undefined);
        }
      }
      return updated;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      repo.addMessage({ scope: 'task', taskId, role: 'system', kind: 'error', content: 'review.failed', meta: { message } });
      const updated = repo.updateTask(taskId, { reviewing: false, lastError: message });
      this.publishTask(updated);
      return updated;
    }
  }

  close(taskId: string): Task {
    const task = this.requireTask(taskId);
    const moved = this.apply(task, 'close');
    const updated = this.deps.repo.updateTask(taskId, { phase: moved.phase, gate: null, gateSince: null });
    this.publishTask(updated);
    return updated;
  }

  reopen(taskId: string): Task {
    const task = this.requireTask(taskId);
    const hasPlan = Boolean(this.deps.repo.latestArtifact(taskId, 'plan'));
    const hasChanges = Boolean(this.deps.repo.latestArtifact(taskId, 'changes'));
    const moved = this.apply(task, 'reopen', { hasPlan, hasChanges });
    const updated = this.deps.repo.updateTask(taskId, {
      phase: moved.phase,
      gate: moved.gate,
      gateSince: moved.gate ? Date.now() : null,
    });
    this.publishTask(updated);
    return updated;
  }

  async retry(taskId: string, options: { agentId?: string | null; machineId?: string | null; mode?: 'plan' | 'run' } = {}): Promise<Task> {
    const task = this.requireTask(taskId);
    const moved = this.apply(task, 'retry');
    const last = this.deps.repo.listRuns(taskId)[0];
    const mode: JobMode = options.mode === 'plan' ? 'plan' : options.mode === 'run' ? 'build' : last?.kind === 'plan' ? 'plan' : 'build';
    const updated = this.deps.repo.updateTask(taskId, {
      phase: moved.phase,
      gate: null,
      gateSince: null,
      lastError: null,
      ...(options.agentId !== undefined ? { agentId: options.agentId } : {}),
      ...(options.machineId !== undefined ? { machineId: options.machineId } : {}),
    });
    this.publishTask(updated);
    this.enqueue({ taskId, mode });
    this.pump();
    return updated;
  }

  hibernate(taskId: string): Task {
    const active = this.active.get(taskId);
    if (active) active.controller.abort();
    const task = this.requireTask(taskId);
    if (['queued', 'planning', 'building'].includes(task.phase)) {
      const updated = this.deps.repo.updateTask(taskId, { phase: 'todo', lastError: null, gate: null, gateSince: null, reviewing: false });
      this.addSystemMessage(taskId, 'notice', 'run.stopped', { hibernated: true });
      this.publishTask(updated);
      return updated;
    }
    return task;
  }

  stop(taskId: string): Task {
    const active = this.active.get(taskId);
    if (active) {
      active.controller.abort();
    }
    const task = this.requireTask(taskId);
    if (task.phase === 'planning' || task.phase === 'building' || task.phase === 'queued') {
      const updated = this.deps.repo.updateTask(taskId, { phase: 'failed', lastError: '已停止', gate: null, gateSince: null });
      this.publishTask(updated);
      return updated;
    }
    return task;
  }

  async rewind(taskId: string, checkpointId?: string): Promise<Task> {
    if (this.active.has(taskId)) throw new HostError('任务运行中', '先停止任务再回滚');
    const checkpoints = await this.listCheckpoints(taskId);
    if (!checkpoints.length) throw new HostError('没有可回滚的检查点', '先创建一个检查点');
    const target = checkpointId ? checkpoints.find((item) => item.id === checkpointId || item.sha === checkpointId) : checkpoints[0];
    if (!target) throw new HostError('检查点不存在');
    const { headSha } = await this.restoreCheckpoint(taskId, target.id);
    const updated = this.deps.repo.updateTask(taskId, { phase: 'todo', lastError: null, gate: null, gateSince: null, reviewing: false });
    this.addSystemMessage(taskId, 'notice', 'run.rewound', { checkpointId: target.id, headSha });
    this.publishTask(updated);
    return updated;
  }

  async routePreview(taskId: string, machineId?: string | null, agentId?: string | null): Promise<Route> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    const machine = this.requireMachine(machineId ?? task.machineId ?? project.machineId);
    return this.routeService.route(task, project, machine, {
      agentId: agentId !== undefined ? agentId : task.agentId,
    });
  }

  isRunning(taskId: string): boolean {
    return this.active.has(taskId);
  }

  /** Removes worktrees, branches and every record that belongs to a project. */
  async deleteProject(projectId: string, force = false): Promise<void> {
    const project = this.deps.repo.getProject(projectId);
    if (!project) return;
    const tasks = this.deps.repo.listTasks({}).filter((task) => task.projectId === projectId);
    const busy = tasks.filter((task) => ['queued', 'planning', 'building'].includes(task.phase));
    if (busy.length && !force) throw new HostError(`任务 #${busy[0]!.seq} 还在运行；停止它，或确认强制删除`);
    if (busy.length && force) {
      for (const task of busy) this.active.get(task.id)?.controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    for (const task of tasks) {
      const machine = this.deps.repo.getMachine(task.machineId ?? project.machineId);
      if (!machine || machine.kind !== 'local' && !machine.host) continue;
      try {
        const host = await this.deps.hosts.get(machine.id);
        await removeWorktree(host, project.repoPath, this.worktreePath(machine, project, task)).catch(() => undefined);
        await deleteBranch(host, project.repoPath, this.branchFor(task)).catch(() => undefined);
      } catch {
        // removing a stale worktree must not block the deletion
      }
    }
    if (project.cliPlacement === 'local') {
      const localMachine = this.deps.repo.listMachines().find((item) => item.kind === 'local');
      if (localMachine) {
        try {
          const localHost = await this.deps.hosts.get(localMachine.id);
          await localHost.rmrf(localClonePath(project, this.deps.dataDir)).catch(() => undefined);
        } catch {
          // best effort
        }
      }
    }
    this.deps.repo.deleteProject(projectId);
  }

  async dispose(): Promise<void> {
    this.closed = true;
    for (const active of this.active.values()) active.controller.abort();
    this.queue = [];
  }

  // ------------------------------------------------------------------ queue

  private enqueue(job: Job): void {
    if (this.queue.some((item) => item.taskId === job.taskId)) return;
    this.queue.push(job);
  }

  private pump(): void {
    if (this.closed) return;
    for (const job of [...this.queue]) {
      const task = this.deps.repo.getTask(job.taskId);
      if (!task) {
        this.queue = this.queue.filter((item) => item !== job);
        continue;
      }
      const project = this.deps.repo.getProject(task.projectId);
      const machineId = task.machineId ?? project?.machineId;
      if (!machineId) continue;
      const machine = this.deps.repo.getMachine(machineId);
      const limit = machine?.concurrency ?? 3;
      if ((this.used.get(machineId) ?? 0) >= limit) continue;
      this.queue = this.queue.filter((item) => item !== job);
      this.used.set(machineId, (this.used.get(machineId) ?? 0) + 1);
      void this.execute(job)
        .catch((error: unknown) => this.reportJobFailure(job, error))
        .finally(() => {
          this.used.set(machineId, Math.max(0, (this.used.get(machineId) ?? 1) - 1));
          this.pump();
        });
    }
  }

  // --------------------------------------------------------------- execution

  private async execute(job: Job): Promise<void> {
    if (this.closed) return;
    const task = this.deps.repo.getTask(job.taskId);
    if (!task) return;
    if (job.mode === 'merge') {
      await this.executeMerge(task);
      return;
    }
    await this.executeAgentRun(task, job);
  }

  /** Last-resort handler: never leave a rejected run as an unhandled rejection. */
  private reportJobFailure(job: Job, error: unknown): void {
    if (this.closed) return;
    const message = error instanceof Error ? error.message : String(error);
    try {
      const task = this.deps.repo.getTask(job.taskId);
      if (task && ['queued', 'planning', 'building'].includes(task.phase)) {
        const failed = this.deps.repo.updateTask(job.taskId, { phase: 'failed', lastError: message, reviewing: false });
        this.publishTask(failed);
      }
    } catch {
      // database already closed during shutdown
    }
    console.error(`[yfy] job ${job.mode} for ${job.taskId} failed: ${message}`);
  }

  private async executeAgentRun(task: Task, job: Job): Promise<void> {
    if ((task.repoIds?.length ?? 0) > 1) {
      await this.executeMultiAgentRun(task, job);
      return;
    }
    const repo = this.deps.repo;
    const project = this.requireProject(task.projectId);
    const machine = this.requireMachine(task.machineId ?? project.machineId);
    const repoConfig = this.repoConfig(task, project);
    const agent = this.resolveAgent(task.agentId);

    if (agent && agent.quotaRemaining !== null && agent.quotaRemaining !== undefined && agent.quotaRemaining <= 0 && (!agent.quotaResetAt || agent.quotaResetAt > Date.now())) {
      throw new HostError('Agent 配额已用尽', `${agent.name} 剩余配额为 0${agent.quotaNote ? `（${agent.quotaNote}）` : ''}；请更新配额或更换 Agent`);
    }
    const route = task.route ?? (await this.routeService.route(task, project, machine, { agentId: agent?.id ?? null }));
    const controller = new AbortController();
    this.active.set(task.id, { taskId: task.id, machineId: machine.id, controller });

    const mode: 'plan' | 'build' = job.mode === 'plan' ? 'plan' : 'build';
    const branch = this.branchFor(task);
    const useLocalCli = project.cliPlacement === 'local' && route.runtime.startsWith('cli:');
    const localMachine = useLocalCli ? (repo.listMachines().find((item) => item.kind === 'local') ?? null) : null;
    if (useLocalCli && !localMachine) {
      throw new HostError('没有本机执行器', '本机 CL I模式需要一台可用的本机机器');
    }
    const worktree = useLocalCli
      ? path.join(this.deps.dataDir, 'worktrees-local', project.slug || project.id, `task-${task.seq}`)
      : this.worktreePath(machine, project, task);
    const run = repo.createRun({
      taskId: task.id,
      kind: mode,
      executor: route.executor,
      runtime: route.runtime,
      model: route.model,
      machineId: machine.id,
      branch,
      worktree,
    });

    const phase: Phase = mode === 'plan' ? 'planning' : 'building';
    const started = repo.updateTask(task.id, { phase, gate: null, gateSince: null, machineId: machine.id, route });
    this.publishTask(started);
    this.deps.bus.publish({ type: 'run.start', runId: run.id, taskId: task.id, payload: { run, phase } });

    const emit = (type: 'thinking' | 'text' | 'tool' | 'log' | 'usage', payload: Record<string, unknown>) => {
      this.deps.bus.publish({ type: `run.${type}` as const, runId: run.id, taskId: task.id, payload });
    };

    let baseSha = '';
    let gitEnv: Record<string, string> = {};
    let clonePath = project.repoPath;
    let host: Awaited<ReturnType<HostRegistry['get']>>;
    try {
      if (useLocalCli) {
        host = await this.deps.hosts.get(localMachine!.id);
        const clone = await ensureLocalClone(host, { ...project, slug: `${project.slug}-${task.repoId ?? 'primary'}`, repoPath: repoConfig.repoPath, remoteUrl: repoConfig.remoteUrl }, machine, this.deps.dataDir);
        clonePath = clone.clonePath;
        gitEnv = clone.env;
        const baseRef = `origin/${repoConfig.baseBranch}`;
        baseSha = await currentSha(host, clonePath, baseRef);
        if (!(await host.exists(worktree))) {
          emit('log', { text: `创建本机 worktree ${worktree}` });
          await addWorktree(host, clonePath, worktree, branch, baseRef);
          await this.applyWorktreeConfig(host, clonePath, worktree, emit);
        }
        await this.runWorktreeHooks(host, clonePath, worktree, 'onStart', emit);
        emit('log', { text: `本机 CLI 模式：操作远端仓库 ${repoConfig.repoPath}` });
      } else {
        host = await this.deps.hosts.get(machine.id);
        if (!(await isRepo(host, repoConfig.repoPath))) {
          throw new EngineError('项目仓库不可用', `在 ${machine.name} 上找不到 git 仓库：${repoConfig.repoPath}`);
        }
        baseSha = await currentSha(host, repoConfig.repoPath, repoConfig.baseBranch);
        if (!(await host.exists(worktree))) {
          emit('log', { text: `创建 worktree ${worktree}` });
          await addWorktree(host, repoConfig.repoPath, worktree, branch, repoConfig.baseBranch);
          await this.applyWorktreeConfig(host, repoConfig.repoPath, worktree, emit);
        }
        await this.runWorktreeHooks(host, repoConfig.repoPath, worktree, 'onStart', emit);
      }
      repo.updateRun(run.id, { baseSha, branch, worktree });

      const planText = mode === 'build' ? (repo.latestArtifact(task.id, 'plan')?.content ?? null) : null;
      const provider = route.runtime === 'api:openai' ? await this.providerFor(agent) : null;
      const toolbox = route.runtime === 'api:openai' ? await buildMcpToolbox(repo, this.deps.secrets) : null;
      const preset = route.runtime.startsWith('cli:') ? effectivePreset(repo, route.runtime) : null;
      const runner = createRunner(route, provider, toolbox, preset);

      emit('log', { text: `${runner.id} 开始执行 · ${machine.name}${agent ? ` · ${agent.name}` : ''}` });
      const result = await runner.run({
        task: started,
        run,
        project,
        agent,
        machine,
        host,
        worktree,
        baseSha,
        branch,
        mode,
        route,
        preset,
        planText,
        ...this.agentContext(project, agent),
        feedback: job.feedback ?? null,
        signal: controller.signal,
        emit,
      });

      await this.runWorktreeHooks(host, useLocalCli ? clonePath : repoConfig.repoPath, worktree, 'onComplete', emit);
      if (mode === 'plan') {
        const plan = result.plan ?? '';
        const artifact = repo.addArtifact({ taskId: task.id, runId: run.id, kind: 'plan', content: plan, title: 'Plan' });
        const current = repo.getTask(task.id)!;
        const moved = transition(current, 'plan-complete', { hasPlan: true, hasChanges: false });
        if (!moved.ok) throw new EngineError('阶段流转失败', moved.message);
        const updated = repo.updateTask(task.id, { phase: moved.phase, gate: moved.gate, gateSince: Date.now(), reviewing: false, tokens: current.tokens + result.tokens });
        repo.updateRun(run.id, { status: 'done', endedAt: Date.now(), usage: { tokens: result.tokens, steps: result.steps } });
        this.addSystemMessage(task.id, 'plan-chip', 'plan.ready', { artifactId: artifact.id, runId: run.id, version: artifact.version });
        this.notify('gate', updated.title, 'gate.plan', task.id);
        this.publishTask(updated);
        this.deps.bus.publish({ type: 'run.end', runId: run.id, taskId: task.id, payload: { status: 'done', usage: { tokens: result.tokens, steps: result.steps } } });
        if (this.autopilotFor(task)) {
          setTimeout(() => void this.confirm(task.id).catch(() => undefined), 50);
        }
        return;
      }

      const head = await commitAll(host, worktree, `${task.title} (#${task.seq})`);
      const headSha = head ?? baseSha;
      if (useLocalCli) {
        await pushBranch(host, worktree, branch, gitEnv);
      }
      const meta: ChangesMeta = await diffMeta(host, useLocalCli ? clonePath : repoConfig.repoPath, baseSha, headSha);
      const artifact = repo.addArtifact({
        taskId: task.id,
        runId: run.id,
        kind: 'changes',
        content: '',
        title: 'Changes',
        meta,
      });
      const current = repo.getTask(task.id)!;
      const moved = transition(current, 'build-complete', { hasPlan: true, hasChanges: true });
      if (!moved.ok) throw new EngineError('阶段流转失败', moved.message);
      // Close the run before the task parks at the gate: clients that see the
      // gate immediately call Done, and the merge path must already see a
      // finished build run / change artifact.
      repo.updateRun(run.id, { status: 'done', endedAt: Date.now(), headSha, usage: { tokens: result.tokens, steps: result.steps } });
      const updated = repo.updateTask(task.id, {
        phase: moved.phase,
        gate: moved.gate,
        gateSince: Date.now(),
        reviewing: false,
        tokens: current.tokens + result.tokens,
      });
      this.addSystemMessage(task.id, 'plan-chip', 'changes.ready', {
        artifactId: artifact.id,
        runId: run.id,
        version: artifact.version,
        files: meta.files.length,
        additions: meta.additions,
        deletions: meta.deletions,
      });
      this.notify('gate', updated.title, 'gate.changes', task.id);
      this.publishTask(updated);
      this.deps.bus.publish({ type: 'run.changes', runId: run.id, taskId: task.id, payload: { meta } });
      this.deps.bus.publish({ type: 'run.end', runId: run.id, taskId: task.id, payload: { status: 'done', usage: { tokens: result.tokens, steps: result.steps } } });
      if (this.autopilotFor(task)) {
        setTimeout(() => void this.complete(task.id, { merge: true }).catch(() => undefined), 50);
      }
    } catch (error) {
      const aborted = controller.signal.aborted;
      const message = error instanceof EngineError ? error.message : error instanceof HostError ? `${error.message}${error.detail ? `：${error.detail}` : ''}` : String(error);
      const detail = error instanceof EngineError ? error.detail : error instanceof HostError ? error.detail : undefined;
      if (worktree) await this.runWorktreeHooks(host!, useLocalCli ? clonePath : repoConfig.repoPath, worktree, 'onFailure', emit).catch(() => undefined);
      repo.updateRun(run.id, { status: aborted ? 'stopped' : 'failed', endedAt: Date.now(), error: [message, detail].filter(Boolean).join('\n') });
      const current = repo.getTask(task.id);
      if (current && (current.phase === 'planning' || current.phase === 'building' || current.phase === 'queued')) {
        const failed = repo.updateTask(task.id, {
          phase: 'failed',
          lastError: [message, detail].filter(Boolean).join(' · '),
          reviewing: false,
        });
        this.addSystemMessage(task.id, 'error', aborted ? 'run.stopped' : 'run.failed', { message, detail: detail ?? null });
        this.notify('failed', failed.title, aborted ? 'run.stopped' : 'run.failed', task.id);
        this.publishTask(failed);
      }
      this.deps.bus.publish({ type: 'run.error', runId: run.id, taskId: task.id, payload: { message, detail: detail ?? null, aborted } });
      this.deps.bus.publish({ type: 'run.end', runId: run.id, taskId: task.id, payload: { status: aborted ? 'stopped' : 'failed' } });
    } finally {
      this.active.delete(task.id);
    }
  }

  private safeRepoDir(name: string, repoId: string): string {
    const safe = name.replace(/[\\/:*?"<>|]+/g, '-').replace(/^\.+$/, '').trim();
    return safe || repoId;
  }

  /** One agent run over several repository worktrees rooted in one task folder. */
  private async executeMultiAgentRun(task: Task, job: Job): Promise<void> {
    const repo = this.deps.repo;
    const project = this.requireProject(task.projectId);
    const machine = this.requireMachine(task.machineId ?? project.machineId);
    if (project.cliPlacement === 'local') {
      throw new HostError('多仓库暂不支持本机 CLI', '请把项目 CLI 执行位置改为「服务器 CLI」');
    }
    const selected = (task.repoIds ?? [])
      .map((id) => repo.listProjectRepos(project.id).find((item) => item.id === id))
      .filter((item): item is ProjectRepo => Boolean(item));
    if (selected.length < 2) throw new HostError('跨仓库任务至少需要两个仓库');
    const agent = this.resolveAgent(task.agentId);

    if (agent && agent.quotaRemaining !== null && agent.quotaRemaining !== undefined && agent.quotaRemaining <= 0 && (!agent.quotaResetAt || agent.quotaResetAt > Date.now())) {
      throw new HostError('Agent 配额已用尽', `${agent.name} 剩余配额为 0${agent.quotaNote ? `（${agent.quotaNote}）` : ''}；请更新配额或更换 Agent`);
    }
    const route = task.route ?? (await this.routeService.route(task, project, machine, { agentId: agent?.id ?? null }));
    const controller = new AbortController();
    this.active.set(task.id, { taskId: task.id, machineId: machine.id, controller });

    const mode: 'plan' | 'build' = job.mode === 'plan' ? 'plan' : 'build';
    const branch = this.branchFor(task);
    const root = `${this.worktreePath(machine, project, task)}-multi`;
    const run = repo.createRun({
      taskId: task.id,
      kind: mode,
      executor: route.executor,
      runtime: route.runtime,
      model: route.model,
      machineId: machine.id,
      branch,
      worktree: root,
    });
    const phase: Phase = mode === 'plan' ? 'planning' : 'building';
    const started = repo.updateTask(task.id, { phase, gate: null, gateSince: null, machineId: machine.id, route });
    this.publishTask(started);
    this.deps.bus.publish({ type: 'run.start', runId: run.id, taskId: task.id, payload: { run, phase } });

    const emit = (type: 'thinking' | 'text' | 'tool' | 'log' | 'usage', payload: Record<string, unknown>) => {
      this.deps.bus.publish({ type: `run.${type}` as const, runId: run.id, taskId: task.id, payload });
    };

    let host: Awaited<ReturnType<HostRegistry['get']>>;
    try {
      host = await this.deps.hosts.get(machine.id);
      const repos: RunRepo[] = [];
      for (const item of selected) {
        const name = this.safeRepoDir(item.name, item.id);
        const sub = host.join(root, name);
        const baseSha = await currentSha(host, item.repoPath, item.baseBranch);
        if (!(await host.exists(sub))) {
          emit('log', { text: `创建 worktree ${item.name}` });
          await addWorktree(host, item.repoPath, sub, branch, item.baseBranch);
          await this.applyWorktreeConfig(host, item.repoPath, sub, emit);
        }
        repos.push({ repoId: item.id, name, repoPath: item.repoPath, worktree: sub, branch, baseSha, headSha: baseSha });
      }
      for (const item of selected) {
        await this.runWorktreeHooks(host, item.repoPath, host.join(root, this.safeRepoDir(item.name, item.id)), 'onStart', emit);
      }
      repo.updateRun(run.id, { branch, worktree: root, baseSha: repos[0]!.baseSha, repos });
      emit('log', { text: `跨仓库工作区 ${root}（${repos.map((item) => item.name).join(', ')}）` });

      const planText = mode === 'build' ? (repo.latestArtifact(task.id, 'plan')?.content ?? null) : null;
      const provider = route.runtime === 'api:openai' ? await this.providerFor(agent) : null;
      const toolbox = route.runtime === 'api:openai' ? await buildMcpToolbox(repo, this.deps.secrets) : null;
      const preset = route.runtime.startsWith('cli:') ? effectivePreset(repo, route.runtime) : null;
      const runner = createRunner(route, provider, toolbox, preset);
      emit('log', { text: `${runner.id} 开始执行 · ${machine.name}${agent ? ` · ${agent.name}` : ''}` });

      const result = await runner.run({
        task: started,
        run,
        project,
        agent,
        machine,
        host,
        worktree: root,
        baseSha: repos[0]!.baseSha,
        branch,
        mode,
        route,
        preset,
        planText,
        ...this.agentContext(project, agent),
        feedback: job.feedback ?? null,
        signal: controller.signal,
        emit,
      });

      for (const item of repos) {
        await this.runWorktreeHooks(host, item.repoPath, item.worktree, 'onComplete', emit);
      }
      if (mode === 'plan') {
        const plan = result.plan ?? '';
        const artifact = repo.addArtifact({ taskId: task.id, runId: run.id, kind: 'plan', content: plan, title: 'Plan' });
        const current = repo.getTask(task.id)!;
        const moved = transition(current, 'plan-complete', { hasPlan: true, hasChanges: false });
        if (!moved.ok) throw new EngineError('阶段流转失败', moved.message);
        repo.updateRun(run.id, { status: 'done', endedAt: Date.now(), usage: { tokens: result.tokens, steps: result.steps } });
        const updated = repo.updateTask(task.id, { phase: moved.phase, gate: moved.gate, gateSince: Date.now(), reviewing: false, tokens: current.tokens + result.tokens });
        this.addSystemMessage(task.id, 'plan-chip', 'plan.ready', { artifactId: artifact.id, runId: run.id, version: artifact.version });
        this.notify('gate', updated.title, 'gate.plan', task.id);
        this.publishTask(updated);
        this.deps.bus.publish({ type: 'run.end', runId: run.id, taskId: task.id, payload: { status: 'done', usage: { tokens: result.tokens, steps: result.steps } } });
        if (this.autopilotFor(task)) {
          setTimeout(() => void this.confirm(task.id).catch(() => undefined), 50);
        }
        return;
      }

      const repoMeta: NonNullable<ChangesMeta['repos']> = [];
      for (const item of repos) {
        const head = await commitAll(host, item.worktree, `${task.title} (#${task.seq})`);
        item.headSha = head ?? item.baseSha;
        const meta = await diffMeta(host, item.repoPath, item.baseSha, item.headSha);
        repoMeta.push({ repoId: item.repoId, name: item.name, baseSha: item.baseSha, headSha: item.headSha, files: meta.files, additions: meta.additions, deletions: meta.deletions });
      }
      const files = repoMeta.flatMap((item) => item.files.map((file) => ({ ...file, path: `${item.name}/${file.path}` })));
      const meta: ChangesMeta = {
        baseSha: repos[0]!.baseSha,
        headSha: repos[repos.length - 1]!.headSha,
        files,
        additions: repoMeta.reduce((sum, item) => sum + item.additions, 0),
        deletions: repoMeta.reduce((sum, item) => sum + item.deletions, 0),
        truncated: false,
        repos: repoMeta,
      };
      const artifact = repo.addArtifact({ taskId: task.id, runId: run.id, kind: 'changes', content: '', title: 'Changes', meta });
      const current = repo.getTask(task.id)!;
      const moved = transition(current, 'build-complete', { hasPlan: true, hasChanges: true });
      if (!moved.ok) throw new EngineError('阶段流转失败', moved.message);
      repo.updateRun(run.id, { status: 'done', endedAt: Date.now(), headSha: meta.headSha, repos, usage: { tokens: result.tokens, steps: result.steps } });
      const updated = repo.updateTask(task.id, { phase: moved.phase, gate: moved.gate, gateSince: Date.now(), reviewing: false, tokens: current.tokens + result.tokens });
      this.addSystemMessage(task.id, 'plan-chip', 'changes.ready', { artifactId: artifact.id, runId: run.id, version: artifact.version, files: meta.files.length, additions: meta.additions, deletions: meta.deletions });
      this.notify('gate', updated.title, 'gate.changes', task.id);
      this.publishTask(updated);
      this.deps.bus.publish({ type: 'run.changes', runId: run.id, taskId: task.id, payload: { meta } });
      this.deps.bus.publish({ type: 'run.end', runId: run.id, taskId: task.id, payload: { status: 'done', usage: { tokens: result.tokens, steps: result.steps } } });
      if (this.autopilotFor(task)) {
        setTimeout(() => void this.complete(task.id, { merge: true }).catch(() => undefined), 50);
      }
    } catch (error) {
      const aborted = controller.signal.aborted;
      const message = error instanceof EngineError ? error.message : error instanceof HostError ? `${error.message}${error.detail ? `：${error.detail}` : ''}` : String(error);
      const detail = error instanceof EngineError ? error.detail : error instanceof HostError ? error.detail : undefined;
      repo.updateRun(run.id, { status: aborted ? 'stopped' : 'failed', endedAt: Date.now(), error: [message, detail].filter(Boolean).join('\\n') });
      const current = repo.getTask(task.id);
      if (current && (current.phase === 'planning' || current.phase === 'building' || current.phase === 'queued')) {
        const failed = repo.updateTask(task.id, { phase: 'failed', lastError: [message, detail].filter(Boolean).join(' · '), reviewing: false });
        this.addSystemMessage(task.id, 'error', aborted ? 'run.stopped' : 'run.failed', { message, detail: detail ?? null });
        this.notify('failed', failed.title, aborted ? 'run.stopped' : 'run.failed', task.id);
        this.publishTask(failed);
      }
      this.deps.bus.publish({ type: 'run.error', runId: run.id, taskId: task.id, payload: { message, detail: detail ?? null, aborted } });
      this.deps.bus.publish({ type: 'run.end', runId: run.id, taskId: task.id, payload: { status: aborted ? 'stopped' : 'failed' } });
    } finally {
      this.active.delete(task.id);
    }
  }

  private async executeMultiMerge(task: Task): Promise<void> {
    const repo = this.deps.repo;
    const project = this.requireProject(task.projectId);
    const machine = this.requireMachine(task.machineId ?? project.machineId);
    const selected = (task.repoIds ?? [])
      .map((id) => repo.listProjectRepos(project.id).find((item) => item.id === id))
      .filter((item): item is ProjectRepo => Boolean(item));
    const branch = this.branchFor(task);
    const run = repo.createRun({ taskId: task.id, kind: 'merge', executor: 'mock', runtime: 'mock', model: null, machineId: machine.id, branch, worktree: null });
    this.deps.bus.publish({ type: 'run.start', runId: run.id, taskId: task.id, payload: { run } });
    try {
      const host = await this.deps.hosts.get(machine.id);
      const results: { name: string; ok: boolean; detail?: string }[] = [];
      for (const item of selected) {
        const result = await this.withProjectLock(`merge:${project.id}`, () =>
          mergeBranch(host, item.repoPath, item.baseBranch, branch, project.mergeStrategy),
        );
        results.push({ name: item.name, ok: result.ok, detail: result.detail });
        if (!result.ok) {
          const content = [
            '# 合并冲突',
            '',
            `仓库 \`${item.name}\` 的任务分支 \`${branch}\` 与基线 \`${item.baseBranch}\` 冲突。`,
            '',
            ...(result.conflicts?.map((file) => `- ${file}`) ?? []),
          ].join('\n');
          repo.addArtifact({ taskId: task.id, runId: run.id, kind: 'conflict', title: 'Conflict', content, meta: { files: result.conflicts ?? [], branch, baseBranch: item.baseBranch, repo: item.name } });
          repo.updateRun(run.id, { status: 'failed', endedAt: Date.now(), error: `${item.name}: ${result.detail}` });
          const current = repo.getTask(task.id)!;
          const updated = repo.updateTask(task.id, { phase: 'review', gate: 'changes', gateSince: current.gateSince ?? Date.now(), lastError: `${item.name}: ${result.detail}` });
          this.addSystemMessage(task.id, 'error', 'merge.failed', { message: `${item.name}: ${result.detail}` });
          this.notify('failed', updated.title, 'merge.failed', task.id);
          this.publishTask(updated);
          this.deps.bus.publish({ type: 'run.error', runId: run.id, taskId: task.id, payload: { message: result.detail } });
          return;
        }
      }
      repo.updateRun(run.id, { status: 'done', endedAt: Date.now() });
      const done = repo.updateTask(task.id, { phase: 'done', gate: null, gateSince: null, reviewing: false });
      this.addSystemMessage(task.id, 'notice', 'task.done');
      this.notify('done', done.title, 'done', task.id);
      this.publishTask(done);
      if (project.deleteBranchOnDone) {
        for (const item of selected) {
          await removeWorktree(host, item.repoPath, `${this.worktreePath(machine, project, task)}-multi/${item.name}`).catch(() => undefined);
          await deleteBranch(host, item.repoPath, branch).catch(() => undefined);
        }
      }
      this.deps.bus.publish({ type: 'run.end', runId: run.id, taskId: task.id, payload: { status: 'done', merged: true, repos: results } });
    } catch (error) {
      const message = error instanceof HostError ? `${error.message}：${error.detail ?? ''}` : String(error);
      repo.updateRun(run.id, { status: 'failed', endedAt: Date.now(), error: message });
      const current = repo.getTask(task.id)!;
      const updated = repo.updateTask(task.id, { phase: 'review', gate: 'changes', gateSince: current.gateSince ?? Date.now(), lastError: message });
      this.addSystemMessage(task.id, 'error', 'merge.failed', { message });
      this.notify('failed', updated.title, 'merge.failed', task.id);
      this.publishTask(updated);
      this.deps.bus.publish({ type: 'run.error', runId: run.id, taskId: task.id, payload: { message } });
    }
  }

  private async executeMerge(task: Task): Promise<void> {
    if ((task.repoIds?.length ?? 0) > 1) {
      await this.executeMultiMerge(task);
      return;
    }
    const repo = this.deps.repo;
    const project = this.requireProject(task.projectId);
    const machine = this.requireMachine(task.machineId ?? project.machineId);
    const repoConfig = this.repoConfig(task, project);
    const branch = this.branchFor(task);
    const run = repo.createRun({
      taskId: task.id,
      kind: 'merge',
      executor: 'mock',
      runtime: 'mock',
      model: null,
      machineId: machine.id,
      branch,
      worktree: null,
    });
    this.deps.bus.publish({ type: 'run.start', runId: run.id, taskId: task.id, payload: { run } });
    try {
      const host = await this.deps.hosts.get(machine.id);
      const result = await this.withProjectLock(`merge:${project.id}`, () =>
        mergeBranch(host, repoConfig.repoPath, repoConfig.baseBranch, branch, project.mergeStrategy),
      );
      if (!result.ok) {
        repo.updateRun(run.id, { status: 'failed', endedAt: Date.now(), error: result.detail });
        const current = repo.getTask(task.id)!;
        if (result.conflicts?.length) {
          const content = [
            '# 合并冲突',
            '',
            `任务分支 \`${branch}\` 与基线 \`${repoConfig.baseBranch}\` 改了同一批文件，自动合并失败。`,
            '',
            '## 冲突文件',
            '',
            ...result.conflicts.map((file) => `- ${file}`),
            '',
            '## 处理方式',
            '',
            `1. 在工作区解决：\`${this.worktreePath(machine, project, task)}\``,
            '2. 在该目录执行 `git rebase ' + repoConfig.baseBranch + '`，解决冲突后 `git add -A && git rebase --continue`',
            '3. 回到任务页点「完成并合并」重试',
            '',
            '> 两个 Agent 各自在独立 worktree 工作，构建阶段不会互相踩；冲突只发生在合并回基线时。合并已按项目串行执行，后合并的任务需要先对齐基线。',
          ].join('\n');
          repo.addArtifact({ taskId: task.id, runId: run.id, kind: 'conflict', title: 'Conflict', content, meta: { files: result.conflicts, branch, baseBranch: project.baseBranch } });
          this.addSystemMessage(task.id, 'error', 'merge.conflict', { files: result.conflicts, branch });
        }
        const updated = repo.updateTask(task.id, { phase: 'review', gate: 'changes', gateSince: current.gateSince ?? Date.now(), lastError: result.detail });
        this.addSystemMessage(task.id, 'error', 'merge.failed', { message: result.detail });
        this.notify('failed', updated.title, 'merge.failed', task.id);
        this.publishTask(updated);
        this.deps.bus.publish({ type: 'run.error', runId: run.id, taskId: task.id, payload: { message: result.detail } });
        return;
      }
      repo.updateRun(run.id, { status: 'done', endedAt: Date.now(), headSha: result.sha ?? null });
      const done = repo.updateTask(task.id, { phase: 'done', gate: null, gateSince: null, reviewing: false });
      this.addSystemMessage(task.id, 'notice', 'task.done');
      this.notify('done', done.title, 'done', task.id);
      this.publishTask(done);
      const worktree = this.worktreePath(machine, project, task);
      if (project.deleteBranchOnDone) {
        await removeWorktree(host, repoConfig.repoPath, worktree).catch(() => undefined);
        await deleteBranch(host, repoConfig.repoPath, branch).catch(() => undefined);
      }
      if (project.cliPlacement === 'local') {
        const localMachine = repo.listMachines().find((item) => item.kind === 'local');
        if (localMachine) {
          const localHost = await this.deps.hosts.get(localMachine.id);
          await removeWorktree(localHost, localClonePath(project, this.deps.dataDir), this.localWorktreePath(project, task)).catch(() => undefined);
          await deleteBranch(localHost, localClonePath(project, this.deps.dataDir), branch).catch(() => undefined);
        }
      }
      this.deps.bus.publish({ type: 'run.end', runId: run.id, taskId: task.id, payload: { status: 'done', merged: true } });
    } catch (error) {
      const message = error instanceof HostError ? `${error.message}：${error.detail ?? ''}` : String(error);
      repo.updateRun(run.id, { status: 'failed', endedAt: Date.now(), error: message });
      const current = repo.getTask(task.id)!;
      const updated = repo.updateTask(task.id, { phase: 'review', gate: 'changes', gateSince: current.gateSince ?? Date.now(), lastError: message });
      this.addSystemMessage(task.id, 'error', 'merge.failed', { message });
      this.notify('failed', updated.title, 'merge.failed', task.id);
      this.publishTask(updated);
      this.deps.bus.publish({ type: 'run.error', runId: run.id, taskId: task.id, payload: { message } });
    }
  }

  private async withProjectLock<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.mergeChains.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.mergeChains.set(key, tail);
    await previous.catch(() => undefined);
    try {
      return await task();
    } finally {
      release();
      if (this.mergeChains.get(key) === tail) this.mergeChains.delete(key);
    }
  }

  // ---------------------------------------------------------------- helpers

  private apply(task: Task, action: TaskAction, ctx?: { hasPlan: boolean; hasChanges: boolean }) {
    const hasPlan = ctx?.hasPlan ?? Boolean(this.deps.repo.latestArtifact(task.id, 'plan'));
    const hasChanges = ctx?.hasChanges ?? Boolean(this.deps.repo.latestArtifact(task.id, 'changes'));
    const moved = transition(task, action, { hasPlan, hasChanges });
    if (!moved.ok) throw new HostError(moved.message, moved.code);
    return moved;
  }

  private requireTask(taskId: string): Task {
    const task = this.deps.repo.getTask(taskId);
    if (!task) throw new HostError('任务不存在', taskId);
    return task;
  }

  private requireProject(projectId: string): Project {
    const project = this.deps.repo.getProject(projectId);
    if (!project) throw new HostError('项目不存在', projectId);
    return project;
  }

  private requireMachine(machineId: string): Machine {
    const machine = this.deps.repo.getMachine(machineId);
    if (!machine) throw new HostError('机器不存在', machineId);
    return machine;
  }

  private resolveAgent(agentId: string | null): Agent | null {
    if (!agentId) return null;
    return this.deps.repo.getAgent(agentId);
  }

  private branchFor(task: Task): string {
    return `yfw/${task.seq}-${slugify(task.title, 'task')}`;
  }

  private localWorktreePath(project: Project, task: Task): string {
    return path.join(this.deps.dataDir, 'worktrees-local', project.slug || project.id, `task-${task.seq}`);
  }

  private worktreePath(machine: Machine, project: Project, task: Task): string {
    const base = machine.workRoot.replace(/[\\/]+$/, '');
    const sep = machine.kind === 'ssh' ? '/' : base.includes('\\') ? '\\' : '/';
    return `${base}${sep}${project.slug}${sep}task-${task.seq}`;
  }

  private agentContext(project: Project, agent: Agent | null): { skills: string | null; memory: string | null; knowledge: string | null } {
    const rules = this.deps.repo.getProjectRules(project.id).trim();
    const skills = this.deps.repo
      .listSkills()
      .filter((skill) => skill.scope === 'team' || (skill.scope === 'project' && skill.projectId === project.id) || (skill.scope === 'agent' && agent && skill.agentId === agent.id))
      .map((skill) => `## ${skill.name}\n${skill.content}`)
      .join('\n\n');
    const combined = [rules ? `# 项目规则\n${rules}` : '', skills].filter(Boolean).join('\n\n');
    const knowledge = this.deps.repo
      .listKnowledge()
      .filter((entry) => entry.scope === 'team' || (entry.scope === 'project' && entry.projectId === project.id))
      .map((entry) => `## ${entry.title}\n${entry.content}`)
      .join('\n\n');
    const memory = agent ? this.deps.repo.agentMemory(agent.id).content : '';
    return { skills: combined || null, memory: memory || null, knowledge: knowledge || null };
  }

  private autopilotFor(task: Task): boolean {
    return Boolean(task.topicId && this.deps.repo.getTopic(task.topicId)?.autopilot);
  }

  private async providerFor(agent: Agent | null): Promise<ApiProvider | null> {
    return resolveProvider(this.deps.repo, this.deps.secrets, agent);
  }

  private addSystemMessage(taskId: string, kind: 'notice' | 'error' | 'plan-chip', code: string, meta?: Record<string, unknown>): void {
    this.deps.repo.addMessage({ scope: 'task', taskId, role: 'system', kind, content: code, meta: meta ?? null });
  }

  private notify(kind: 'gate' | 'failed' | 'done' | 'info', title: string, body: string, taskId: string): void {
    this.deps.repo.addNotification({ kind, title, body, taskId });
    this.deps.bus.publish({ type: 'notification', taskId, payload: { kind, title, body } });
  }

  private publishTask(task: Task): void {
    this.deps.bus.publish({ type: 'task.update', taskId: task.id, payload: { task } });
  }
}

export function newTaskId(): string {
  return `task_${nanoid(10)}`;
}
