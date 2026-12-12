import { describe, expect, it } from 'vitest';
import os from 'node:os';
import { TerminalManager } from '../src/desktop/terminal';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('terminal manager', () => {
  it('starts a shell, echoes output and stops it', async () => {
    const events: { id: string; data: string }[] = [];
    const exits: { id: string; code: number | null }[] = [];
    const manager = new TerminalManager((channel, payload) => {
      if (channel === 'yfy:terminal-data') events.push(payload as { id: string; data: string });
      if (channel === 'yfy:terminal-exit') exits.push(payload as { id: string; code: number | null });
    });

    const result = manager.start('test-shell', os.tmpdir());
    expect(result.ok).toBe(true);
    await sleep(400);
    manager.write('test-shell', 'echo yfy-shell-test\r\n');

    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !events.some((event) => event.data.includes('yfy-shell-test'))) {
      await sleep(100);
    }
    expect(events.map((event) => event.data).join('')).toContain('yfy-shell-test');
    manager.kill('test-shell');
    await sleep(300);
    expect(exits.length).toBeGreaterThan(0);
  }, 20_000);
});
