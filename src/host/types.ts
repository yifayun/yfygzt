import type { MachineCapabilities } from '../shared/types';

export interface ExecOptions {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface StreamEvent {
  stream: 'stdout' | 'stderr';
  chunk: string;
}

export interface CommandHandle {
  onData(listener: (event: StreamEvent) => void): void;
  write(data: string): void;
  end(): void;
  wait(): Promise<{ code: number; signal: string | null }>;
  kill(): Promise<void>;
}

export interface HostStat {
  isFile: boolean;
  isDirectory: boolean;
  size: number;
  mtimeMs: number;
}

/**
 * A place where repositories live and agents run. Implementations are the
 * local machine and any SSH-reachable server.
 */
export interface Host {
  readonly machineId: string;
  readonly kind: 'local' | 'ssh' | 'wsl';
  readonly label: string;

  exec(argv: string[], options?: ExecOptions): Promise<ExecResult>;
  execShell(script: string, options?: ExecOptions): Promise<ExecResult>;
  spawn(argv: string[], options?: ExecOptions): Promise<CommandHandle>;

  readFile(file: string): Promise<Buffer>;
  writeFile(file: string, data: string | Buffer): Promise<void>;
  mkdirp(dir: string): Promise<void>;
  rmrf(target: string): Promise<void>;
  exists(target: string): Promise<boolean>;
  stat(target: string): Promise<HostStat | null>;
  join(...parts: string[]): string;

  probe(): Promise<MachineCapabilities>;
  dispose(): Promise<void>;
}

export class HostError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'HostError';
  }
}

export function posixQuote(arg: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function quoteArgv(argv: string[]): string {
  return argv.map(posixQuote).join(' ');
}
