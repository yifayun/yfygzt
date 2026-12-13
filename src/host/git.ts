import type { ChangeFile, ChangesMeta } from '../shared/types';
import { HostError, type ExecResult, type Host } from './types';

export interface GitOptions {
  timeoutMs?: number;
}

export async function git(host: Host, cwd: string | null, args: string[], options: GitOptions = {}): Promise<ExecResult> {
  return host.exec(['git', '-c', 'core.quotepath=false', ...args], { cwd: cwd ?? undefined, timeoutMs: options.timeoutMs ?? 120_000 });
}

export async function gitOk(host: Host, cwd: string | null, args: string[], options: GitOptions = {}): Promise<string> {
  const result = await git(host, cwd, args, options);
  if (result.code !== 0) {
    throw new HostError(`git ${args[0]} 失败`, (result.stderr || result.stdout).trim().slice(0, 600));
  }
  return result.stdout.trim();
}

export async function isRepo(host: Host, dir: string): Promise<boolean> {
  // `--is-inside-work-tree` is true for any subdirectory of any repository,
  // which would silently adopt a parent repo when the given path is nested
  // inside one. Require the path to be the repository root itself.
  const result = await host.exec(['git', 'rev-parse', '--show-toplevel'], { cwd: dir, timeoutMs: 20_000 });
  if (result.code !== 0) return false;
  const topLevel = result.stdout.trim();
  if (!topLevel) return false;
  const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return normalize(topLevel) === normalize(dir);
}

export async function currentSha(host: Host, cwd: string, ref: string): Promise<string> {
  return gitOk(host, cwd, ['rev-parse', ref]);
}

export async function branchExists(host: Host, cwd: string, branch: string): Promise<boolean> {
  const result = await host.exec(['git', 'show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd, timeoutMs: 20_000 });
  return result.code === 0;
}

export async function listBranches(host: Host, cwd: string): Promise<string[]> {
  const output = await gitOk(host, cwd, ['branch', '--format=%(refname:short)']);
  return output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export async function defaultBranch(host: Host, cwd: string): Promise<string> {
  const result = await host.exec(['git', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd, timeoutMs: 20_000 });
  if (result.code === 0) return result.stdout.trim().replace(/^origin\//, '');
  const head = await host.exec(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeoutMs: 20_000 });
  return head.stdout.trim() || 'main';
}

export async function addWorktree(host: Host, repoPath: string, worktree: string, branch: string, base: string): Promise<void> {
  const exists = await branchExists(host, repoPath, branch);
  await host.mkdirp(parent(host, worktree));
  const args = exists
    ? ['worktree', 'add', worktree, branch]
    : ['worktree', 'add', '-b', branch, worktree, base];
  const result = await git(host, repoPath, args, { timeoutMs: 180_000 });
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim();
    if (/already registered|already exists/i.test(detail)) {
      return;
    }
    throw new HostError('创建 worktree 失败', detail.slice(0, 800));
  }
}

export async function removeWorktree(host: Host, repoPath: string, worktree: string): Promise<void> {
  await git(host, repoPath, ['worktree', 'remove', '--force', worktree], { timeoutMs: 60_000 }).catch(() => undefined);
  await git(host, repoPath, ['worktree', 'prune'], { timeoutMs: 30_000 }).catch(() => undefined);
}

export async function commitAll(host: Host, worktree: string, message: string): Promise<string | null> {
  const status = await git(host, worktree, ['status', '--porcelain']);
  if (status.code !== 0) throw new HostError('读取 git 状态失败', status.stderr);
  if (!status.stdout.trim()) return null;
  await gitOk(host, worktree, ['add', '-A']);
  await gitOk(host, worktree, ['-c', 'user.name=YFY Agent', '-c', 'user.email=agent@yfy.local', 'commit', '-m', message, '--no-verify']);
  return currentSha(host, worktree, 'HEAD');
}

export async function diffMeta(host: Host, cwd: string, base: string, head: string): Promise<ChangesMeta> {
  const numstat = await git(host, cwd, ['diff', '--numstat', '--find-renames', base, head], { timeoutMs: 60_000 });
  const nameStatus = await git(host, cwd, ['diff', '--name-status', '--find-renames', base, head], { timeoutMs: 60_000 });
  if (numstat.code !== 0) throw new HostError('读取 diff 失败', numstat.stderr);
  const statusMap = new Map<string, { status: ChangeFile['status']; oldPath: string | null }>();
  for (const line of nameStatus.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const flag = parts[0] ?? '';
    if (flag.startsWith('R')) {
      statusMap.set(parts[2] ?? '', { status: 'renamed', oldPath: parts[1] ?? null });
    } else {
      const status: ChangeFile['status'] =
        flag === 'A' ? 'added' : flag === 'D' ? 'deleted' : flag === 'B' ? 'binary' : 'modified';
      statusMap.set(parts[1] ?? '', { status, oldPath: null });
    }
  }
  const files: ChangeFile[] = [];
  let additions = 0;
  let deletions = 0;
  let truncated = false;
  for (const line of numstat.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [addRaw, delRaw, ...pathParts] = line.split('\t');
    const filePath = pathParts.join('\t');
    const binary = addRaw === '-' || delRaw === '-';
    const add = Number(addRaw) || 0;
    const del = Number(delRaw) || 0;
    additions += add;
    deletions += del;
    if (files.length >= 2000) {
      truncated = true;
      break;
    }
    const info = statusMap.get(filePath);
    files.push({
      path: filePath,
      oldPath: info?.oldPath ?? null,
      status: binary ? 'binary' : (info?.status ?? 'modified'),
      additions: add,
      deletions: del,
    });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { baseSha: base, headSha: head, files, additions, deletions, truncated };
}

export async function diffPatch(host: Host, cwd: string, base: string, head: string, file?: string): Promise<string> {
  const args = ['diff', '--no-color', '-U3', base, head];
  if (file) args.push('--', file);
  const result = await git(host, cwd, args, { timeoutMs: 120_000 });
  if (result.code !== 0) throw new HostError('读取 patch 失败', result.stderr);
  return result.stdout;
}

export async function mergeBranch(
  host: Host,
  repoPath: string,
  baseBranch: string,
  branch: string,
  strategy: 'merge' | 'squash',
): Promise<{ ok: boolean; detail: string; sha?: string; conflicts?: string[] }> {
  const dirty = await git(host, repoPath, ['status', '--porcelain']);
  if (dirty.code !== 0) return { ok: false, detail: dirty.stderr };
  if (dirty.stdout.trim()) {
    return { ok: false, detail: '主仓库存在未提交改动，请先清理后再合并' };
  }
  const checkout = await git(host, repoPath, ['checkout', baseBranch]);
  if (checkout.code !== 0) return { ok: false, detail: checkout.stderr || checkout.stdout };
  const args =
    strategy === 'squash'
      ? ['merge', '--squash', branch]
      : ['-c', 'user.name=YFY Agent', '-c', 'user.email=agent@yfy.local', 'merge', '--no-ff', branch, '-m', `Merge branch '${branch}'`];
  const merge = await git(host, repoPath, args, { timeoutMs: 180_000 });
  if (merge.code !== 0) {
    const unmerged = await git(host, repoPath, ['diff', '--name-only', '--diff-filter=U']).catch(() => null);
    const conflicts = (unmerged?.stdout ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    await git(host, repoPath, ['merge', '--abort']).catch(() => undefined);
    const detail = (merge.stderr || merge.stdout).trim().slice(0, 800);
    return {
      ok: false,
      detail: conflicts.length ? `合并冲突：${conflicts.join('、')}` : detail,
      conflicts,
    };
  }
  if (strategy === 'squash') {
    const commit = await git(host, repoPath, ['-c', 'user.name=YFY Agent', '-c', 'user.email=agent@yfy.local', 'commit', '-m', `Squash merge ${branch}`], { timeoutMs: 60_000 });
    if (commit.code !== 0) return { ok: false, detail: commit.stderr || commit.stdout };
  }
  const sha = await currentSha(host, repoPath, 'HEAD');
  return { ok: true, detail: 'merged', sha };
}

export async function deleteBranch(host: Host, repoPath: string, branch: string): Promise<void> {
  await git(host, repoPath, ['branch', '-D', branch], { timeoutMs: 30_000 }).catch(() => undefined);
}

export async function listFiles(host: Host, cwd: string): Promise<string[]> {
  const result = await git(host, cwd, ['ls-files'], { timeoutMs: 30_000 });
  if (result.code !== 0) return [];
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

export async function listFilesAt(host: Host, cwd: string, ref: string): Promise<string[]> {
  const result = await git(host, cwd, ['ls-tree', '-r', '--name-only', ref], { timeoutMs: 30_000 });
  if (result.code !== 0) return [];
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

export async function showFile(host: Host, cwd: string, ref: string, file: string): Promise<string> {
  const result = await git(host, cwd, ['show', `${ref}:${file}`], { timeoutMs: 30_000 });
  if (result.code !== 0) throw new HostError('读取文件失败', result.stderr);
  return result.stdout;
}

export async function recentCommits(host: Host, cwd: string, limit = 10): Promise<{ sha: string; subject: string; date: string }[]> {
  const result = await git(host, cwd, ['log', `-${limit}`, '--pretty=format:%H%x09%ad%x09%s', '--date=short'], { timeoutMs: 30_000 });
  if (result.code !== 0) return [];
  return result.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [sha = '', date = '', ...rest] = line.split('\t');
      return { sha, date, subject: rest.join('\t') };
    });
}

function parent(host: Host, target: string): string {
  const normalized = target.replace(/[\\/]+$/, '');
  const index = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  return index > 0 ? normalized.slice(0, index) : normalized;
}
