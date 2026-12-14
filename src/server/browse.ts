import fs from 'node:fs';
import path from 'node:path';
import type { Host } from '../host/types';
import { HostError } from '../host/types';
import { isRepo } from '../host/git';

export interface BrowseResult {
  path: string;
  parent: string | null;
  home: string;
  separator: '/' | '\\';
  isRepo: boolean;
  dirs: { name: string; path: string }[];
}

function quote(value: string): string {
  return `"${value.replace(/"/g, '\\"')}"`;
}

export interface MarkdownScanResult {
  dir: string;
  files: string[];
  truncated: boolean;
}

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown', '.txt']);

/**
 * Finds Markdown documents under `target` so the skills and knowledge pages can
 * import a whole folder of SKILL.md playbooks or notes in one go. Local scans use
 * fs (fast, no quoting); remote scans use `find` so SSH hosts behave the same.
 */
export async function scanMarkdownFiles(host: Host, target: string, maxFiles = 200, maxDepth = 4): Promise<MarkdownScanResult> {
  if (!target.trim()) throw new HostError('请填写目录');
  const dir = target.trim();
  const absolute = dir.startsWith('/') || /^[A-Za-z]:[\\/]/.test(dir) || dir.startsWith('\\\\');
  if (!absolute) throw new HostError('请使用绝对路径', dir);

  const exists = await host.stat(dir).catch(() => null);
  if (!exists) throw new HostError('目录不存在', dir);
  if (!exists.isDirectory) throw new HostError('不是目录', dir);

  let files: string[];
  if (host.kind === 'local') {
    const found: string[] = [];
    const walk = (current: string, depth: number) => {
      if (found.length > maxFiles || depth > maxDepth) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (found.length > maxFiles) return;
        if (entry.name.startsWith('.')) continue;
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) walk(full, depth + 1);
        else if (MARKDOWN_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) found.push(full);
      }
    };
    walk(dir, 0);
    files = found.sort();
  } else {
    const result = await host.execShell(`find ${quote(dir)} -maxdepth ${maxDepth} -type f \\( -iname '*.md' -o -iname '*.markdown' -o -iname '*.txt' \\) 2>/dev/null | head -n ${maxFiles + 1}`);
    if (result.code !== 0 && !result.stdout.trim()) throw new HostError('目录不可读', (result.stderr || result.stdout).trim().slice(0, 300));
    files = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .sort();
  }

  const truncated = files.length > maxFiles;
  return { dir, files: files.slice(0, maxFiles), truncated };
}

async function readHome(host: Host): Promise<string> {
  const command = host.kind === 'local' && process.platform === 'win32' ? 'echo %USERPROFILE%' : 'echo $HOME';
  const result = await host.execShell(command).catch(() => null);
  const home = (result?.stdout ?? '').split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
  if (!home) throw new HostError('无法确定主目录');
  return home;
}

/** Lists directories on a machine so the UI can pick a repository path. */
export async function browseDirectories(host: Host, requested?: string | null): Promise<BrowseResult> {
  const windows = host.kind === 'local' && process.platform === 'win32';
  const home = await readHome(host);
  const target = (requested && requested.trim()) || home;
  if (!target.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(target) && !target.startsWith('\\\\')) {
    throw new HostError('请使用绝对路径', target);
  }

  let names: string[];
  if (host.kind === 'local') {
    // Read locally with fs: shell quoting for paths with spaces is fragile.
    try {
      names = fs
        .readdirSync(target, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name !== '.git')
        .map((entry) => entry.name);
    } catch (error) {
      throw new HostError('目录不可读', String(error));
    }
  } else {
    const result = await host.execShell(`ls -1Ap ${quote(target)}`);
    if (result.code !== 0) throw new HostError('目录不可读', (result.stderr || result.stdout).trim().slice(0, 300));
    names = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.endsWith('/'))
      .map((line) => line.slice(0, -1))
      .filter((name) => name && name !== '.' && name !== '..' && name !== '.git');
  }

  const separator = windows ? '\\' : '/';
  const join = (name: string) =>
    windows ? path.win32.join(target, name) : path.posix.join(target, name);
  let repo = false;
  try {
    repo = await isRepo(host, target);
  } catch {
    repo = false;
  }

  const parent = windows
    ? path.win32.dirname(target) === target
      ? null
      : path.win32.dirname(target)
    : path.posix.dirname(target) === target
      ? null
      : path.posix.dirname(target);

  return {
    path: target,
    parent,
    home,
    separator,
    isRepo: repo,
    dirs: names.slice(0, 500).map((name) => ({ name, path: join(name) })),
  };
}
