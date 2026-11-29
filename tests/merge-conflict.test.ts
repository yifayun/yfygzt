import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalHost } from '../src/host/local';
import { mergeBranch } from '../src/host/git';

let dir: string;
const host = new LocalHost('test-machine');

async function git(...args: string[]): Promise<void> {
  const result = await host.exec(['git', ...args], { cwd: dir });
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} → ${result.stderr || result.stdout}`);
}

describe('merge conflicts', () => {
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-merge-'));
    await git('init', '-b', 'main');
    await git('config', 'user.name', 'YFY Test');
    await git('config', 'user.email', 'test@yfy.local');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'line one\n');
    await git('add', '-A');
    await git('commit', '-m', 'base');

    await git('checkout', '-b', 'feat/a');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'line one\nfrom A\n');
    await git('add', '-A');
    await git('commit', '-m', 'A changes same line');

    await git('checkout', 'main');
    await git('checkout', '-b', 'feat/b');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'line one\nfrom B\n');
    await git('add', '-A');
    await git('commit', '-m', 'B changes same line');
  }, 120_000);

  afterAll(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may keep a lock briefly
    }
  });

  it('merges the first branch, then reports files for the conflicting one', async () => {
    const first = await mergeBranch(host, dir, 'main', 'feat/a', 'merge');
    expect(first.ok).toBe(true);

    const second = await mergeBranch(host, dir, 'main', 'feat/b', 'merge');
    expect(second.ok).toBe(false);
    expect(second.conflicts).toContain('a.txt');
    expect(second.detail).toContain('a.txt');

    // The merge must be aborted, leaving a clean working tree for the retry.
    const status = await host.exec(['git', 'status', '--porcelain'], { cwd: dir });
    expect(status.stdout.trim()).toBe('');
  }, 120_000);
});
