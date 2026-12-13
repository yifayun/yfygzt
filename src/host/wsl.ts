import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import type { MachineCapabilities } from '../shared/types';
import { HostError, posixQuote, type CommandHandle, type ExecOptions, type ExecResult, type Host, type HostStat } from './types';

function wslArgs(distro: string, cwd: string | undefined, argv: string[]): string[] {
  return ['-d', distro, ...(cwd ? ['--cd', cwd] : []), '--', ...argv];
}

function runWsl(distro: string, argv: string[], options: ExecOptions = {}): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('wsl.exe', wslArgs(distro, options.cwd, argv), {
      env: { ...process.env, ...options.env },
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = options.timeoutMs
      ? setTimeout(() => {
          if (settled) return;
          settled = true;
          child.kill('SIGKILL');
          reject(new HostError('WSL 命令超时', argv.join(' ')));
        }, options.timeoutMs)
      : null;
    child.stdout?.on('data', (chunk) => (stdout += String(chunk)));
    child.stderr?.on('data', (chunk) => (stderr += String(chunk)));
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({ code: code ?? 0, stdout, stderr });
    });
  });
}

function runWslBuffer(distro: string, argv: string[], options: ExecOptions = {}): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn('wsl.exe', wslArgs(distro, options.cwd, argv), { env: { ...process.env, ...options.env }, windowsHide: true });
    const chunks: Buffer[] = [];
    let stderr = '';
    const timer = options.timeoutMs
      ? setTimeout(() => {
          child.kill('SIGKILL');
          reject(new HostError('WSL 命令超时', argv.join(' ')));
        }, options.timeoutMs)
      : null;
    child.stdout?.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    child.stderr?.on('data', (chunk) => (stderr += String(chunk)));
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 0, stdout: Buffer.concat(chunks), stderr });
    });
  });
}

/** A Windows host that executes everything inside a WSL distribution. */
export class WslHost implements Host {
  readonly kind = 'wsl' as const;
  readonly label: string;

  constructor(
    readonly machineId: string,
    private readonly distro: string,
  ) {
    this.label = `WSL · ${distro}`;
  }

  async exec(argv: string[], options: ExecOptions = {}): Promise<ExecResult> {
    if (!argv.length) throw new HostError('空命令');
    return runWsl(this.distro, argv, options);
  }

  async execShell(script: string, options: ExecOptions = {}): Promise<ExecResult> {
    return runWsl(this.distro, ['bash', '-lc', script], options);
  }

  async spawn(argv: string[], options: ExecOptions = {}): Promise<CommandHandle> {
    const child = spawn('wsl.exe', wslArgs(this.distro, options.cwd, argv), { env: { ...process.env, ...options.env }, windowsHide: true });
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
    const result = await runWslBuffer(this.distro, ['bash', '-lc', `base64 -w0 -- ${posixQuote(file)}`]);
    if (result.code !== 0) throw new HostError('无法读取文件', result.stderr);
    return Buffer.from(result.stdout.toString('utf8'), 'base64');
  }

  async writeFile(file: string, data: string | Buffer): Promise<void> {
    const base64 = Buffer.from(data).toString('base64');
    const result = await this.execShell(`mkdir -p "$(dirname ${posixQuote(file)})" && printf %s ${posixQuote(base64)} | base64 -d > ${posixQuote(file)}`);
    if (result.code !== 0) throw new HostError('无法写入文件', result.stderr);
  }

  async mkdirp(dir: string): Promise<void> {
    const result = await this.execShell(`mkdir -p ${posixQuote(dir)}`);
    if (result.code !== 0) throw new HostError('无法创建目录', result.stderr);
  }

  async rmrf(target: string): Promise<void> {
    const result = await this.execShell(`rm -rf ${posixQuote(target)}`);
    if (result.code !== 0) throw new HostError('无法删除', result.stderr);
  }

  async exists(target: string): Promise<boolean> {
    const result = await this.execShell(`test -e ${posixQuote(target)}`);
    return result.code === 0;
  }

  async stat(target: string): Promise<HostStat | null> {
    const result = await this.execShell(`if [ -e ${posixQuote(target)} ]; then stat -c '%F|%s|%Y' ${posixQuote(target)}; fi`);
    if (result.code !== 0 || !result.stdout.trim()) return null;
    const [type, size, mtime] = result.stdout.trim().split('|');
    return {
      isFile: type?.includes('regular') ?? false,
      isDirectory: type?.includes('directory') ?? false,
      size: Number(size ?? 0),
      mtimeMs: Number(mtime ?? 0) * 1000,
    };
  }

  join(...parts: string[]): string {
    return path.posix.join(...parts);
  }

  async probe(): Promise<MachineCapabilities> {
    const uname = await this.exec(['uname', '-srm']).catch(() => null);
    const nodeVersion = await this.exec(['node', '--version']).catch(() => null);
    const gitVersion = await this.exec(['git', '--version']).catch(() => null);
    const claude = await this.execShell('command -v claude').catch(() => null);
    const codex = await this.execShell('command -v codex').catch(() => null);
    const disk = await this.execShell("df -Pk / | tail -1 | awk '{print $4}'").catch(() => null);
    return {
      os: uname?.code === 0 ? uname.stdout.trim() : `WSL ${this.distro}`,
      node: nodeVersion?.code === 0 ? nodeVersion.stdout.trim() : undefined,
      git: gitVersion?.code === 0 ? gitVersion.stdout.trim() : undefined,
      gitVersion: gitVersion?.code === 0 ? gitVersion.stdout.trim() : undefined,
      claude: claude?.code === 0 ? claude.stdout.trim() : undefined,
      codex: codex?.code === 0 ? codex.stdout.trim() : undefined,
      diskFreeGb: disk?.code === 0 ? Number(disk.stdout.trim()) / 1024 / 1024 : undefined,
      workRootWritable: true,
    };
  }

  async dispose(): Promise<void> {
    // nothing to release
  }
}
