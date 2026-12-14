import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalHost } from '../src/host/local';
import { restorePathFromCommit, snapshotMeta, snapshotPatch } from '../src/host/git';

/**
 * Checkpoints live on `refs/yfy/checkpoints/...`, never on a branch, so the diff
 * helpers have to compare a commit against the live worktree — including files the
 * agent created but never staged. These tests pin that behaviour: the snapshot
 * index must not disturb the real index, and a single file must be restorable
 * (or removed when the checkpoint predates it).
 */

let dir: string;
const host = new LocalHost('test-machine');

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await host.exec(['git', ...args], { cwd });
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} → ${result.stderr || result.stdout}`);
  return result.stdout;
}

describe('checkpoint diff and per-file restore', () => {
  let checkpointSha = '';

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-cpdiff-'));
    await git(dir, 'init', '-b', 'main');
    await git(dir, 'config', 'user.name', 'YFY Test');
    await git(dir, 'config', 'user.email', 'test@yfy.local');

    fs.writeFileSync(path.join(dir, 'kept.txt'), 'one\ntwo\n');
    fs.writeFileSync(path.join(dir, 'edited.txt'), 'before\n');
    fs.writeFileSync(path.join(dir, 'gone.txt'), 'bye\n');
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-m', 'checkpoint base');
    checkpointSha = (await git(dir, 'rev-parse', 'HEAD')).trim();
    await git(dir, 'update-ref', 'refs/yfy/checkpoints/task_test/repo_a/1', checkpointSha);

    // Work done after the checkpoint: edit, delete, and create a brand-new file.
    fs.writeFileSync(path.join(dir, 'edited.txt'), 'after\n');
    fs.rmSync(path.join(dir, 'gone.txt'));
    fs.writeFileSync(path.join(dir, 'brand-new.txt'), 'fresh\n');
  }, 120_000);

  afterAll(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may keep a lock briefly
    }
  });

  it('lists worktree changes against the checkpoint, including untracked files', async () => {
    const meta = await snapshotMeta(host, dir, checkpointSha);
    expect(meta.headSha).toBe('WORKTREE');
    expect(meta.baseSha).toBe(checkpointSha);

    const byPath = Object.fromEntries(meta.files.map((file) => [file.path, file.status]));
    expect(byPath['edited.txt']).toBe('modified');
    expect(byPath['gone.txt']).toBe('deleted');
    expect(byPath['brand-new.txt']).toBe('added');
    expect(byPath['kept.txt']).toBeUndefined();
    expect(meta.additions).toBeGreaterThan(0);
    expect(meta.deletions).toBeGreaterThan(0);
  }, 60_000);

  it('renders a unified patch and can scope it to one file', async () => {
    const all = await snapshotPatch(host, dir, checkpointSha);
    expect(all).toContain('edited.txt');
    expect(all).toContain('+after');
    expect(all).toContain('-before');
    expect(all).toContain('brand-new.txt');
    expect(all).toContain('-bye');

    const only = await snapshotPatch(host, dir, checkpointSha, 'edited.txt');
    expect(only).toContain('edited.txt');
    expect(only).not.toContain('brand-new.txt');
  }, 60_000);

  it('leaves the real index untouched', async () => {
    const status = await git(dir, 'status', '--porcelain');
    const lines = status.split(/\r?\n/).filter(Boolean).sort();
    expect(lines).toEqual([' M edited.txt', ' D gone.txt', '?? brand-new.txt'].sort());
  }, 60_000);

  it('restores a modified file and deletes a file the checkpoint never had', async () => {
    // git checkout applies the platform line endings, so compare normalised text.
    const read = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8').replace(/\r\n/g, '\n');

    expect(await restorePathFromCommit(host, dir, checkpointSha, 'edited.txt')).toBe('restored');
    expect(read('edited.txt')).toBe('before\n');

    expect(await restorePathFromCommit(host, dir, checkpointSha, 'brand-new.txt')).toBe('removed');
    expect(fs.existsSync(path.join(dir, 'brand-new.txt'))).toBe(false);

    expect(await restorePathFromCommit(host, dir, checkpointSha, 'gone.txt')).toBe('restored');
    expect(read('gone.txt')).toBe('bye\n');

    const after = await snapshotMeta(host, dir, checkpointSha);
    expect(after.files).toHaveLength(0);
  }, 60_000);
});