import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalHost } from '../src/host/local';
import { ensureLocalClone, pushBranch, remoteRepoUrl } from '../src/server/local-clone';
import type { Machine, Project } from '../src/shared/types';

let root: string;
let source: string;
let dataDir: string;
const host = new LocalHost('test');

async function git(cwd: string, ...args: string[]): Promise<void> {
  const result = await host.exec(['git', ...args], { cwd });
  if (result.code !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr || result.stdout}`);
}

const machine = { id: 'm', kind: 'local', host: null, port: null, user: null, authKind: null, keyPath: null } as unknown as Machine;
const project = (repoPath: string) =>
  ({ id: 'p', slug: 'demo', repoPath, baseBranch: 'main', cliPlacement: 'local' }) as unknown as Project;

describe('local clone for local CLI mode', () => {
  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-clone-'));
    source = path.join(root, 'source');
    dataDir = path.join(root, 'data');
    fs.mkdirSync(source, { recursive: true });
    await git(source, 'init', '-b', 'main');
    await git(source, 'config', 'user.name', 'Test');
    await git(source, 'config', 'user.email', 'test@yfy.local');
    fs.writeFileSync(path.join(source, 'README.md'), 'base\n');
    await git(source, 'add', '-A');
    await git(source, 'commit', '-m', 'base');
  }, 120_000);

  afterAll(() => {
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore locks
    }
  });

  it('builds ssh and local repository URLs', () => {
    const sshMachine = { kind: 'ssh', host: 'example.com', port: 2222, user: 'root' } as unknown as Machine;
    expect(remoteRepoUrl(project('/srv/my app'), sshMachine)).toBe('ssh://root@example.com:2222/srv/my%20app');
    expect(remoteRepoUrl(project('D:/work/app'), machine)).toBe('D:/work/app');
  });

  it('clones the repository, works in a worktree and pushes a branch back', async () => {
    const clone = await ensureLocalClone(host, project(source), machine, dataDir);
    expect(fs.existsSync(path.join(clone.clonePath, '.git'))).toBe(true);

    const worktree = path.join(dataDir, 'worktrees-local', 'demo', 'task-1');
    await host.mkdirp(path.dirname(worktree));
    await git(clone.clonePath, 'worktree', 'add', '-b', 'yfw/1-test', worktree, 'origin/main');
    await git(worktree, 'config', 'user.name', 'Test');
    await git(worktree, 'config', 'user.email', 'test@yfy.local');
    fs.writeFileSync(path.join(worktree, 'README.md'), 'changed by local cli\n');
    await git(worktree, 'add', '-A');
    await git(worktree, 'commit', '-m', 'local change');
    await pushBranch(host, worktree, 'yfw/1-test', clone.env);

    const branches = await host.exec(['git', 'branch', '--format=%(refname:short)'], { cwd: source });
    expect(branches.stdout).toContain('yfw/1-test');
  }, 180_000);
});
