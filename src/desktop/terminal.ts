import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

interface Session {
  child: ChildProcessWithoutNullStreams;
}

/** Local interactive shell sessions for the task terminal panel. */
export class TerminalManager {
  private sessions = new Map<string, Session>();

  constructor(private readonly send: (channel: string, payload: unknown) => void) {}

  start(id: string, cwd: string): { ok: boolean; shell?: string; error?: string } {
    this.kill(id);
    const shell = process.platform === 'win32' ? process.env.ComSpec ?? 'cmd.exe' : process.env.SHELL ?? '/bin/bash';
    try {
      const child = spawn(shell, [], {
        cwd,
        env: { ...process.env, TERM: 'xterm-256color' },
        windowsHide: true,
      }) as ChildProcessWithoutNullStreams;
      child.stdout.on('data', (chunk: Buffer) => this.send('yfy:terminal-data', { id, data: chunk.toString() }));
      child.stderr.on('data', (chunk: Buffer) => this.send('yfy:terminal-data', { id, data: chunk.toString() }));
      child.on('exit', (code: number | null) => {
        this.sessions.delete(id);
        this.send('yfy:terminal-exit', { id, code });
      });
      child.on('error', (error: Error) => {
        this.send('yfy:terminal-data', { id, data: `\r\n[shell error] ${error.message}\r\n` });
      });
      this.sessions.set(id, { child });
      this.send('yfy:terminal-data', { id, data: `YFY shell · ${shell}\r\n` });
      return { ok: true, shell };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  write(id: string, data: string): void {
    const session = this.sessions.get(id);
    if (!session) return;
    try {
      session.child.stdin.write(data);
    } catch {
      // ignore writes to a closed shell
    }
  }

  kill(id: string): void {
    const session = this.sessions.get(id);
    if (!session) return;
    this.sessions.delete(id);
    try {
      session.child.kill();
    } catch {
      // already gone
    }
  }

  killAll(): void {
    for (const id of [...this.sessions.keys()]) this.kill(id);
  }
}
