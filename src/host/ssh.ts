import crypto from 'node:crypto';
import path from 'node:path';
import { Client, type SFTPWrapper } from 'ssh2';
import type { MachineCapabilities } from '../shared/types';
import { HostError, type CommandHandle, type ExecOptions, type ExecResult, type Host, type HostStat, quoteArgv } from './types';

export interface SshCredentials {
  host: string;
  port: number;
  user: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  trustedFingerprint?: string | null;
  onFingerprint?: (fingerprint: string) => void;
}

export class TrustRequiredError extends HostError {
  constructor(
    readonly fingerprint: string,
    readonly host: string,
  ) {
    super('需要确认服务器指纹', `首次连接 ${host}，请在弹窗中确认指纹 SHA256:${fingerprint} 后再继续。`);
    this.name = 'TrustRequiredError';
  }
}

export class SshHost implements Host {
  readonly kind = 'ssh' as const;
  readonly label: string;
  private client: Client | null = null;
  private sftpSession: SFTPWrapper | null = null;
  private connecting: Promise<void> | null = null;

  constructor(
    readonly machineId: string,
    private readonly credentials: SshCredentials,
  ) {
    this.label = `${credentials.user}@${credentials.host}`;
  }

  async exec(argv: string[], options: ExecOptions = {}): Promise<ExecResult> {
    const command = this.buildCommand(argv, options);
    return this.execRaw(command, options);
  }

  async execShell(script: string, options: ExecOptions = {}): Promise<ExecResult> {
    return this.execRaw(script, options);
  }

  async spawn(argv: string[], options: ExecOptions = {}): Promise<CommandHandle> {
    const command = this.buildCommand(argv, options);
    const client = await this.ensureClient();
    const listeners: ((event: { stream: 'stdout' | 'stderr'; chunk: string }) => void)[] = [];
    let closed = false;
    const stream = await new Promise<import('ssh2').ClientChannel>((resolve, reject) => {
      client.exec(command, (error, channel) => (error ? reject(new HostError('远端命令启动失败', String(error))) : resolve(channel)));
    });
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => listeners.forEach((l) => l({ stream: 'stdout', chunk })));
    stream.stderr.setEncoding('utf8');
    stream.stderr.on('data', (chunk: string) => listeners.forEach((l) => l({ stream: 'stderr', chunk })));
    const done = new Promise<{ code: number; signal: string | null }>((resolve) => {
      stream.on('close', (code: number | null, signal?: string) => {
        closed = true;
        resolve({ code: code ?? 0, signal: signal ?? null });
      });
    });
    return {
      onData(listener) {
        listeners.push(listener);
      },
      write(data: string) {
        stream.write(data);
      },
      end() {
        stream.end();
      },
      wait: () => done,
      kill: async () => {
        if (!closed) {
          try {
            stream.signal('TERM');
          } catch {
            stream.close();
          }
        }
      },
    };
  }

  async readFile(file: string): Promise<Buffer> {
    const sftp = await this.ensureSftp();
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      const stream = sftp.createReadStream(file);
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve());
    });
    return Buffer.concat(chunks);
  }

  async writeFile(file: string, data: string | Buffer): Promise<void> {
    const sftp = await this.ensureSftp();
    const buffer = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    await new Promise<void>((resolve, reject) => {
      const stream = sftp.createWriteStream(file);
      stream.on('error', reject);
      stream.on('close', () => resolve());
      stream.end(buffer);
    });
  }

  async mkdirp(dir: string): Promise<void> {
    const result = await this.execShell(`mkdir -p ${shellQuote(dir)}`);
    if (result.code !== 0) throw new HostError('远端创建目录失败', result.stderr);
  }

  async rmrf(target: string): Promise<void> {
    const result = await this.execShell(`rm -rf ${shellQuote(target)}`);
    if (result.code !== 0) throw new HostError('远端删除失败', result.stderr);
  }

  async exists(target: string): Promise<boolean> {
    const sftp = await this.ensureSftp();
    try {
      await new Promise<void>((resolve, reject) => {
        sftp.stat(target, (error) => (error ? reject(error) : resolve()));
      });
      return true;
    } catch {
      return false;
    }
  }

  async stat(target: string): Promise<HostStat | null> {
    const sftp = await this.ensureSftp();
    try {
      const stats = await new Promise<import('ssh2').Stats>((resolve, reject) => {
        sftp.stat(target, (error, value) => (error || !value ? reject(error ?? new Error('stat failed')) : resolve(value)));
      });
      return {
        isFile: stats.isFile(),
        isDirectory: stats.isDirectory(),
        size: stats.size,
        mtimeMs: stats.mtime * 1000,
      };
    } catch {
      return null;
    }
  }

  join(...parts: string[]): string {
    return path.posix.join(...parts);
  }

  async probe(): Promise<MachineCapabilities> {
    const script = [
      'echo "OS:$(uname -s 2>/dev/null || echo unknown)"',
      'echo "ARCH:$(uname -m 2>/dev/null || echo unknown)"',
      'echo "GIT:$(git --version 2>/dev/null || echo none)"',
      'echo "NODE:$(node --version 2>/dev/null || echo none)"',
      'echo "CLAUDE:$(command -v claude 2>/dev/null || echo none)"',
      'echo "CODEX:$(command -v codex 2>/dev/null || echo none)"',
      'echo "DISKKB:$(df -Pk "$HOME" 2>/dev/null | tail -1 | awk \'{print $4}\')"',
      'echo "HOME:$HOME"',
    ].join('; ');
    const result = await this.execShell(script);
    if (result.code !== 0) {
      throw new HostError('远端探测失败', result.stderr || result.stdout);
    }
    const values = new Map<string, string>();
    for (const line of result.stdout.split(/\r?\n/)) {
      const index = line.indexOf(':');
      if (index > 0) values.set(line.slice(0, index), line.slice(index + 1).trim());
    }
    const none = (value: string | undefined) => (!value || value === 'none' ? undefined : value);
    const diskKb = Number(values.get('DISKKB') ?? 0);
    return {
      os: values.get('OS'),
      arch: values.get('ARCH'),
      git: none(values.get('GIT')),
      gitVersion: none(values.get('GIT')),
      node: none(values.get('NODE')),
      claude: none(values.get('CLAUDE')),
      codex: none(values.get('CODEX')),
      diskFreeGb: diskKb > 0 ? Math.round((diskKb / 1024 / 1024) * 10) / 10 : undefined,
    };
  }

  async dispose(): Promise<void> {
    this.sftpSession = null;
    if (this.client) {
      this.client.end();
      this.client = null;
    }
  }

  private buildCommand(argv: string[], options: ExecOptions): string {
    const pieces: string[] = [];
    if (options.cwd) pieces.push(`cd ${shellQuote(options.cwd)}`);
    if (options.env) {
      for (const [key, value] of Object.entries(options.env)) {
        pieces.push(`export ${key}=${shellQuote(value)}`);
      }
    }
    pieces.push(quoteArgv(argv));
    return pieces.join(' && ');
  }

  private async execRaw(command: string, options: ExecOptions = {}): Promise<ExecResult> {
    const client = await this.ensureClient();
    return new Promise<ExecResult>((resolve, reject) => {
      let settled = false;
      const timer = options.timeoutMs
        ? setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(new HostError('远端命令超时', command.slice(0, 200)));
          }, options.timeoutMs)
        : null;
      client.exec(command, (error, stream) => {
        if (error) {
          if (timer) clearTimeout(timer);
          settled = true;
          reject(new HostError('远端命令执行失败', String(error)));
          return;
        }
        let stdout = '';
        let stderr = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk: string) => {
          stdout += chunk;
        });
        stream.stderr.setEncoding('utf8');
        stream.stderr.on('data', (chunk: string) => {
          stderr += chunk;
        });
        stream.on('close', (code: number | null) => {
          if (timer) clearTimeout(timer);
          if (settled) return;
          settled = true;
          resolve({ code: code ?? 0, stdout, stderr });
        });
      });
    });
  }

  private async ensureClient(): Promise<Client> {
    if (this.client) return this.client;
    if (this.connecting) {
      await this.connecting;
      if (!this.client) throw new HostError('SSH 连接不可用');
      return this.client;
    }
    this.connecting = this.connect();
    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
    if (!this.client) throw new HostError('SSH 连接不可用');
    return this.client;
  }

  private async connect(): Promise<void> {
    const credentials = this.credentials;
    const client = new Client();
    let seenFingerprint: string | null = null;
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        client.end();
        reject(new HostError('SSH 连接超时', `${credentials.host}:${credentials.port}`));
      }, 15000);
      client.on('ready', () => {
        clearTimeout(timeout);
        this.client = client;
        resolve();
      });
      client.on('error', (error) => {
        clearTimeout(timeout);
        reject(new HostError(`SSH 连接失败: ${error.message}`, `目标 ${credentials.user}@${credentials.host}:${credentials.port}`));
      });
      client.on('close', () => {
        this.client = null;
        this.sftpSession = null;
      });
      client.connect({
        host: credentials.host,
        port: credentials.port,
        username: credentials.user,
        password: credentials.password,
        privateKey: credentials.privateKey,
        passphrase: credentials.passphrase,
        readyTimeout: 15000,
        keepaliveInterval: 15000,
        keepaliveCountMax: 4,
        hostVerifier: (key: Buffer) => {
          const fingerprint = crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
          seenFingerprint = fingerprint;
          credentials.onFingerprint?.(fingerprint);
          if (!credentials.trustedFingerprint) return true;
          return credentials.trustedFingerprint === fingerprint;
        },
      });
    });

    if (seenFingerprint && !credentials.trustedFingerprint) {
      const error = new TrustRequiredError(seenFingerprint, credentials.host);
      await this.dispose();
      throw error;
    }
  }

  private async ensureSftp(): Promise<SFTPWrapper> {
    if (this.sftpSession) return this.sftpSession;
    const client = await this.ensureClient();
    this.sftpSession = await new Promise<SFTPWrapper>((resolve, reject) => {
      client.sftp((error, sftp) => (error ? reject(new HostError('SFTP 通道建立失败', String(error))) : resolve(sftp)));
    });
    return this.sftpSession;
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
