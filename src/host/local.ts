import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { MachineCapabilities } from '../shared/types';
import { HostError, type CommandHandle, type ExecOptions, type ExecResult, type Host, type HostStat } from './types';

/** Candidate git binaries on Windows when git is not on PATH. */
const WINDOWS_GIT_CANDIDATES = [
  'C:\\Program Files\\Git\\cmd\\git.exe',
  'C:\\Program Files (x86)\\Git\\cmd\\git.exe',
  path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Git', 'cmd', 'git.exe'),
  path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'WorkBuddy', 'resources', 'vendor', 'PortableGit', 'cmd', 'git.exe'),
  'C:\\Program Files\\MI\\HyperConnect\\2.0.0.429\\resources\\mingit\\cmd\\git.exe',
];

const isWindows = process.platform === 'win32';

export async function resolveLocalGit(): Promise<string | null> {
  if (process.env.GIT_BIN) {
    try {
      await fs.access(process.env.GIT_BIN);
      return process.env.GIT_BIN;
    } catch {
      // fall through
    }
  }
  const probe = await runResolved(['git', '--version'], {}).catch(() => null);
  if (probe && probe.code === 0) {
    const resolved = await resolveExecutable('git');
    if (resolved) return resolved;
  }
  for (const candidate of WINDOWS_GIT_CANDIDATES) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

export class LocalHost implements Host {
  readonly kind = 'local' as const;
  readonly label = '本机';
  private gitBin: string | null | undefined;

  constructor(readonly machineId: string) {}

  async exec(argv: string[], options: ExecOptions = {}): Promise<ExecResult> {
    if (!argv.length) throw new HostError('空命令');
    const resolved = await this.resolveArgv(argv);
    return runResolved(resolved, options);
  }

  async execShell(script: string, options: ExecOptions = {}): Promise<ExecResult> {
    return isWindows
      ? runResolved([process.env.ComSpec ?? 'cmd.exe', '/d', '/s', '/c', script], options)
      : runResolved(['/bin/sh', '-lc', script], options);
  }

  async spawn(argv: string[], options: ExecOptions = {}): Promise<CommandHandle> {
    const resolved = await this.resolveArgv(argv);
    const child = spawnResolved(resolved, options);
    const listeners: ((event: { stream: 'stdout' | 'stderr'; chunk: string }) => void)[] = [];
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => listeners.forEach((listener) => listener({ stream: 'stdout', chunk })));
    child.stderr.on('data', (chunk: string) => listeners.forEach((listener) => listener({ stream: 'stderr', chunk })));
    return {
      onData(listener) {
        listeners.push(listener);
      },
      write(data) {
        child.stdin?.write(data);
      },
      end() {
        child.stdin?.end();
      },
      wait() {
        return new Promise((resolve, reject) => {
          child.on('error', reject);
          child.on('close', (code, signal) => resolve({ code: code ?? 0, signal: signal ?? null }));
        });
      },
      async kill() {
        child.kill('SIGTERM');
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (!child.killed) child.kill('SIGKILL');
      },
    };
  }

  async readFile(file: string): Promise<Buffer> {
    return fs.readFile(file);
  }

  async writeFile(file: string, data: string | Buffer): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
  }

  async mkdirp(dir: string): Promise<void> {
    await fs.mkdir(dir, { recursive: true });
  }

  async rmrf(target: string): Promise<void> {
    await fs.rm(target, { recursive: true, force: true });
  }

  async exists(target: string): Promise<boolean> {
    try {
      await fs.access(target);
      return true;
    } catch {
      return false;
    }
  }

  async stat(target: string): Promise<HostStat | null> {
    try {
      const info = await fs.stat(target);
      return { isFile: info.isFile(), isDirectory: info.isDirectory(), size: info.size, mtimeMs: info.mtimeMs };
    } catch {
      return null;
    }
  }

  join(...parts: string[]): string {
    return path.join(...parts);
  }

  async probe(): Promise<MachineCapabilities> {
    const git = await this.getGitBin();
    const nodeVersion = await this.exec(['node', '--version']).catch(() => null);
    const claude = await this.which('claude');
    const codex = await this.which('codex');
    const disks = await this.diskFreeGb();
    return {
      os: `${process.platform} ${os.release()}`,
      arch: process.arch,
      node: nodeVersion?.code === 0 ? nodeVersion.stdout.trim() : undefined,
      git: git ?? undefined,
      gitVersion: git ? (await this.exec([git, '--version']).then((result) => result.stdout.trim()).catch(() => undefined)) : undefined,
      claude: claude ?? undefined,
      codex: codex ?? undefined,
      diskFreeGb: disks,
      workRootWritable: true,
    };
  }

  async dispose(): Promise<void> {
    // nothing to release
  }

  async getGitBin(): Promise<string | null> {
    if (this.gitBin === undefined) {
      this.gitBin = await resolveLocalGit();
    }
    return this.gitBin;
  }

  private async resolveArgv(argv: string[]): Promise<string[]> {
    if (argv[0] === 'git') {
      const git = await this.getGitBin();
      if (!git) {
        throw new HostError(
          '找不到 git 可执行文件',
          '本机未安装 Git，或未在设置里指定 GIT_BIN。可在「设置 → 通用 → Git 路径」填写。',
        );
      }
      return [git, ...argv.slice(1)];
    }
    const resolved = await resolveExecutable(argv[0]!);
    return [resolved, ...argv.slice(1)];
  }

  private async which(binary: string): Promise<string | null> {
    const probe = isWindows
      ? await runResolved(['where.exe', binary], {}).catch(() => null)
      : await runResolved(['/bin/sh', '-lc', `command -v ${binary}`], {}).catch(() => null);
    if (!probe || probe.code !== 0) return null;
    return resolveExecutable(binary);
  }

  private async diskFreeGb(): Promise<number | undefined> {
    try {
      const stats = await fs.statfs(path.parse(process.cwd()).root);
      return Math.round(((stats.bavail * stats.bsize) / 1024 ** 3) * 10) / 10;
    } catch {
      return undefined;
    }
  }
}

/** Resolves a command name to a concrete Windows/POSIX executable path. */
async function resolveExecutable(name: string): Promise<string> {
  if (name.includes('\\') || name.includes('/')) return name;
  const probe = isWindows
    ? await runResolved(['where.exe', name], {}).catch(() => null)
    : await runResolved(['/bin/sh', '-lc', `command -v ${name}`], {}).catch(() => null);
  if (!probe || probe.code !== 0) return name;
  const lines = probe.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return name;
  if (!isWindows) return lines[0]!;
  const extension = (file: string) => (file.match(/\.[^.\\/]+$/)?.[0] ?? '').toLowerCase();
  for (const candidate of ['.exe', '.cmd', '.bat', '.ps1']) {
    const hit = lines.find((line) => extension(line) === candidate);
    if (hit) return hit;
  }
  return lines[0]!;
}

function quoteWindowsArg(arg: string): string {
  if (arg === '') return '""';
  if (!/[\s"&|<>^]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

/** Spawns a command, going through cmd.exe for .cmd/.bat shims on Windows. */
function spawnResolved(argv: string[], options: ExecOptions): ChildProcessWithoutNullStreams {
  const [command, ...args] = argv;
  const spawnOptions = {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    windowsHide: true,
    shell: false,
  };
  if (!isWindows) return spawn(command!, args, spawnOptions);
  const extension = path.extname(command!).toLowerCase();
  if (extension === '.cmd' || extension === '.bat') {
    const line = [quoteWindowsArg(command!), ...args.map(quoteWindowsArg)].join(' ');
    return spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', line], spawnOptions);
  }
  if (extension === '.ps1') {
    return spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', command!, ...args],
      spawnOptions,
    );
  }
  return spawn(command!, args, spawnOptions);
}

function runResolved(argv: string[], options: ExecOptions): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawnResolved(argv, options);
    } catch (error) {
      reject(new HostError(`命令启动失败: ${argv[0]}`, String(error)));
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeout = options.timeoutMs
      ? setTimeout(() => {
          if (settled) return;
          child.kill('SIGKILL');
        }, options.timeoutMs)
      : null;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      if (stdout.length > 4_000_000) stdout = stdout.slice(-2_000_000);
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      if (stderr.length > 4_000_000) stderr = stderr.slice(-2_000_000);
    });
    child.on('error', (error) => {
      if (timeout) clearTimeout(timeout);
      if (settled) return;
      settled = true;
      reject(new HostError(`命令启动失败: ${argv[0]}`, String(error)));
    });
    child.on('close', (code) => {
      if (timeout) clearTimeout(timeout);
      if (settled) return;
      settled = true;
      resolve({ code: code ?? 0, stdout, stderr });
    });
  });
}
