import { randomUUID } from 'node:crypto';
import type { ChangeFile, ChangesMeta } from '../shared/types';
import { HostError, type ExecResult, type Host } from './types';

export interface GitOptions {
  timeoutMs?: number;
  env?: Record<string, string>;
}

export async function git(host: Host, cwd: string | null, args: string[], options: GitOptions = {}): Promise<ExecResult> {
  return host.exec(['git', '-c', 'core.quotepath=false', ...args], {
    cwd: cwd ?? undefined,
    timeoutMs: options.timeoutMs ?? 120_000,
    ...(options.env ? { env: options.env } : {}),
  });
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
  //
  // `--show-prefix` is the path relative to the top of the working tree, so it
  // is empty exactly when `dir` *is* the root. Comparing that instead of the
  // `--show-toplevel` string avoids false negatives whenever git and the caller
  // spell the same directory differently — notably Windows 8.3 short names
  // (`C:\Users\ADMINI~1\…`) that `os.tmpdir()` hands out while git reports the
  // long form.
  // A missing directory makes the process fail to start (ENOENT) rather than
  // returning a non-zero code, so treat any throw as "not a repository too".
  let result: ExecResult;
  try {
    result = await host.exec(['git', 'rev-parse', '--show-prefix'], { cwd: dir, timeoutMs: 20_000 });
  } catch {
    return false;
  }
  if (result.code !== 0) return false;
  return result.stdout.trim() === '';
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

/**
 * Runs `fn` with a throwaway index that has the working tree staged on top of
 * the given commit. That lets us diff a checkpoint (a bare commit object that no
 * branch points at) against the live worktree — staged, unstaged and untracked
 * files included — without touching the real index.
 */
async function withSnapshotIndex<T>(
  host: Host,
  cwd: string,
  sha: string,
  fn: (env: Record<string, string>) => Promise<T>,
): Promise<T> {
  const gitDirResult = await git(host, cwd, ['rev-parse', '--absolute-git-dir'], { timeoutMs: 20_000 });
  const gitDir = gitDirResult.stdout.trim();
  if (gitDirResult.code !== 0 || !gitDir) throw new HostError('读取 git 目录失败', gitDirResult.stderr);
  const index = host.join(gitDir, `yfy-diff-${randomUUID()}.index`);
  const env = { GIT_INDEX_FILE: index };
  try {
    const seeded = await git(host, cwd, ['read-tree', sha], { timeoutMs: 60_000, env });
    if (seeded.code !== 0) throw new HostError('读取检查点树失败', (seeded.stderr || seeded.stdout).trim().slice(0, 500));
    const staged = await git(host, cwd, ['add', '-A'], { timeoutMs: 120_000, env });
    if (staged.code !== 0) throw new HostError('暂存工作区失败', (staged.stderr || staged.stdout).trim().slice(0, 500));
    return await fn(env);
  } finally {
    await host.rmrf(index).catch(() => undefined);
    await host.rmrf(`${index}.lock`).catch(() => undefined);
  }
}

/** Diff metadata between a checkpoint commit and the current worktree. */
export async function snapshotMeta(host: Host, cwd: string, sha: string): Promise<ChangesMeta> {
  return withSnapshotIndex(host, cwd, sha, async (env) => {
    const numstat = await git(host, cwd, ['diff', '--cached', '--numstat', '--find-renames', sha], { timeoutMs: 60_000, env });
    const nameStatus = await git(host, cwd, ['diff', '--cached', '--name-status', '--find-renames', sha], { timeoutMs: 60_000, env });
    if (numstat.code !== 0) throw new HostError('读取检查点差异失败', numstat.stderr);
    const statusMap = new Map<string, { status: ChangeFile['status']; oldPath: string | null }>();
    for (const line of nameStatus.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split('\t');
      const flag = parts[0] ?? '';
      if (flag.startsWith('R')) statusMap.set(parts[2] ?? '', { status: 'renamed', oldPath: parts[1] ?? null });
      else if (flag.startsWith('A')) statusMap.set(parts[1] ?? '', { status: 'added', oldPath: null });
      else if (flag.startsWith('D')) statusMap.set(parts[1] ?? '', { status: 'deleted', oldPath: null });
      else statusMap.set(parts[1] ?? '', { status: 'modified', oldPath: null });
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
    return { baseSha: sha, headSha: 'WORKTREE', files, additions, deletions, truncated };
  });
}

/** Unified patch between a checkpoint commit and the current worktree. */
export async function snapshotPatch(host: Host, cwd: string, sha: string, file?: string): Promise<string> {
  return withSnapshotIndex(host, cwd, sha, async (env) => {
    const args = ['diff', '--cached', '--no-color', '-U3', sha];
    if (file) args.push('--', file);
    const result = await git(host, cwd, args, { timeoutMs: 120_000, env });
    if (result.code !== 0) throw new HostError('读取检查点差异失败', result.stderr);
    return result.stdout;
  });
}

/**
 * Restores a single path from a checkpoint commit into the worktree. Paths that
 * did not exist at checkpoint time are removed again, which is what "roll back
 * this file" means for a file the agent created after the snapshot.
 */
export async function restorePathFromCommit(host: Host, cwd: string, sha: string, file: string): Promise<'restored' | 'removed'> {
  const exists = await git(host, cwd, ['cat-file', '-e', `${sha}:${file}`], { timeoutMs: 30_000 });
  if (exists.code === 0) {
    const checkout = await git(host, cwd, ['checkout', sha, '--', file], { timeoutMs: 60_000 });
    if (checkout.code !== 0) throw new HostError('还原文件失败', (checkout.stderr || checkout.stdout).trim().slice(0, 500));
    return 'restored';
  }
  const tracked = await git(host, cwd, ['ls-files', '--error-unmatch', '--', file], { timeoutMs: 30_000 });
  if (tracked.code === 0) {
    await git(host, cwd, ['rm', '-f', '--quiet', '--', file], { timeoutMs: 60_000 }).catch(() => undefined);
  }
  const absolute = host.join(cwd, file);
  if (await host.exists(absolute)) await host.rmrf(absolute);
  return 'removed';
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
