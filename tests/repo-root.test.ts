import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isRepo } from '../src/host/git';
import { LocalHost } from '../src/host/local';

// `isRepo` decides whether a project's `repoPath` may be saved. It must accept
// the repository root, reject a subdirectory (so a nested folder cannot silently
// adopt its parent repository), and reject a plain directory. The short-name
// case is the one that regressed in 0.10.16: `os.tmpdir()` can hand back a
// Windows 8.3 path like `C:\Users\ADMINI~1\…` while git reports the long form,
// so comparing `--show-toplevel` strings disagreed; `--show-prefix` does not
// depend on how either side spells the path.
const host = new LocalHost('repo-root-test');

let root: string;
let repo: string;
let longRepo: string | null;

describe('repository root detection', () => {
  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-reporoot-'));
    repo = path.join(root, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const init = await host.exec(['git', 'init', '-q', '-b', 'main', '.'], { cwd: repo });
    expect(init.code, init.stderr).toBe(0);
    fs.mkdirSync(path.join(repo, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'README.md'), 'base\n');

    // `os.tmpdir()` may hand back a Windows 8.3 spelling (`C:\Users\ADMINI~1\…`)
    // while git canonicalises it. Keep the long form too, so the case below only
    // runs where the two genuinely differ.
    const resolved = fs.realpathSync.native(repo);
    longRepo = resolved !== repo ? resolved : null;
  }, 120_000);

  afterAll(() => {
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows may hold git's pack files briefly.
    }
  });

  it('accepts the repository root', async () => {
    await expect(isRepo(host, repo)).resolves.toBe(true);
  });

  it('rejects a subdirectory of the repository', async () => {
    await expect(isRepo(host, path.join(repo, 'nested'))).resolves.toBe(false);
  });

  it('rejects a directory that is not a repository', async () => {
    await expect(isRepo(host, root)).resolves.toBe(false);
  });

  it('rejects a path that does not exist', async () => {
    await expect(isRepo(host, path.join(root, 'missing'))).resolves.toBe(false);
  });

  it('accepts the root spelled with a different but equivalent path form', async () => {
    if (!longRepo) return;
    expect(longRepo).not.toBe(repo);
    await expect(isRepo(host, longRepo)).resolves.toBe(true);
  });
});