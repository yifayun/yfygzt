import path from 'node:path';
import type { Host } from '../host/types';
import { HostError } from '../host/types';
import type { Machine, Project } from '../shared/types';

/** Git URL for a project's repository as seen from this machine. */
export function remoteRepoUrl(project: Project, machine: Machine): string {
  if (machine.kind === 'local') return project.repoPath;
  if (!machine.host || !machine.user) throw new HostError('远端仓库地址不完整');
  const encoded = project.repoPath
    .split('/')
    .map((part, index) => (index === 0 ? '' : encodeURIComponent(part)))
    .join('/');
  return `ssh://${encodeURIComponent(machine.user)}@${machine.host}:${machine.port ?? 22}${encoded}`;
}

/** GIT_SSH_COMMAND for key based machines; null when the machine uses a password. */
export function sshCommand(machine: Machine, dataDir: string): string | null {
  if (machine.authKind !== 'key' || !machine.keyPath) return null;
  const knownHosts = path.join(dataDir, 'ssh', 'git_known_hosts');
  const key = machine.keyPath.replace(/"/g, '\\"');
  return [
    'ssh',
    `-i "${key}"`,
    `-p ${machine.port ?? 22}`,
    '-o IdentitiesOnly=yes',
    '-o StrictHostKeyChecking=accept-new',
    `-o UserKnownHostsFile="${knownHosts}"`,
  ].join(' ');
}

export function localClonePath(project: Project, dataDir: string): string {
  return path.join(dataDir, 'clones', project.slug || project.id);
}

export interface LocalClone {
  clonePath: string;
  env: Record<string, string>;
  remoteUrl: string;
}

/**
 * Clones (or fetches) the project repository on this machine so a local CLI can
 * work on it. The first run downloads, later runs are incremental.
 */
export async function ensureLocalClone(
  localHost: Host,
  project: Project,
  machine: Machine,
  dataDir: string,
): Promise<LocalClone> {
  const clonePath = localClonePath(project, dataDir);
  const remoteUrl = remoteRepoUrl(project, machine);
  const env: Record<string, string> = {};
  if (machine.kind === 'ssh') {
    const command = sshCommand(machine, dataDir);
    if (!command) {
      throw new HostError('本机 CLI 需要 SSH 密钥登录', '这台机器使用的是密码登录；请改用密钥，或把执行位置切回「服务器」');
    }
    env.GIT_SSH_COMMAND = command;
  }
  if (await localHost.exists(path.join(clonePath, '.git'))) {
    const fetch = await localHost.exec(['git', '-C', clonePath, 'fetch', '--prune', 'origin'], { env, timeoutMs: 300_000 });
    if (fetch.code !== 0) {
      throw new HostError('更新远端仓库失败', (fetch.stderr || fetch.stdout).trim().slice(0, 800));
    }
  } else {
    await localHost.mkdirp(path.dirname(clonePath));
    const clone = await localHost.exec(['git', 'clone', remoteUrl, clonePath], { env, timeoutMs: 900_000 });
    if (clone.code !== 0) {
      throw new HostError('拉取远端仓库失败', (clone.stderr || clone.stdout).trim().slice(0, 800));
    }
  }
  return { clonePath, env, remoteUrl };
}

/** Pushes a task branch back to the remote repository so the server can merge it. */
export async function pushBranch(host: Host, worktree: string, branch: string, env: Record<string, string>): Promise<void> {
  const push = await host.exec(['git', '-C', worktree, 'push', 'origin', `HEAD:refs/heads/${branch}`], { env, timeoutMs: 600_000 });
  if (push.code !== 0) {
    throw new HostError('推送分支到服务器失败', (push.stderr || push.stdout).trim().slice(0, 800));
  }
}
