import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../src/server/index';
import type { Schedule, Task } from '../src/shared/types';

let server: RunningServer;
let base: string;
let dataDir: string;
let projectId: string;

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(base + url, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${url} → ${response.status}: ${await response.text()}`);
  return (await response.json()) as T;
}

async function status(method: string, url: string, body?: unknown): Promise<number> {
  const response = await fetch(base + url, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.status;
}

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-schedules-'));
  server = await startServer({ dataDir, port: 0, staticDir: null, seed: true, token: null });
  base = `http://127.0.0.1:${server.port}`;
  // The seed only guarantees a team; sample projects/tasks come from /api/demo.
  const demo = await api<{ projectId: string | null }>('POST', '/api/demo', {});
  projectId = demo.projectId ?? (await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap')).projects[0]!.id;
}, 120_000);

afterAll(async () => {
  await server?.close();
  if (process.env.YFY_KEEP_TEST_DATA === '1') {
    console.log('[test] kept data dir', dataDir);
    return;
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
});

describe('schedules', () => {
  it('rejects invalid input', async () => {
    expect(await status('POST', '/api/schedules', { projectId, spec: 'x' })).toBe(400);
    expect(await status('POST', '/api/schedules', { title: 'x', spec: 'x' })).toBe(400);
    expect(await status('POST', '/api/schedules', { projectId, title: 'x', spec: 'x' })).toBe(400);
    expect(await status('POST', '/api/schedules', { projectId, title: 'x', dailyTime: '25:99' })).toBe(400);
  });

  it('creates interval and daily schedules with a next run', async () => {
    const before = Date.now();
    const interval = await api<Schedule>('POST', '/api/schedules', {
      projectId,
      title: 'interval schedule',
      spec: 'check deps',
      intervalMinutes: 30,
      mode: 'plan',
    });
    expect(interval.id).toMatch(/^sch_/);
    expect(interval.enabled).toBe(true);
    expect(interval.intervalMinutes).toBe(30);
    expect(interval.dailyTime).toBeNull();
    expect(interval.nextRunAt).toBeGreaterThanOrEqual(before + 29 * 60_000);

    const daily = await api<Schedule>('POST', '/api/schedules', {
      projectId,
      title: 'daily schedule',
      spec: 'daily check',
      dailyTime: '09:30',
      mode: 'run',
    });
    expect(daily.dailyTime).toBe('09:30');
    expect(daily.mode).toBe('run');
    expect(daily.nextRunAt).toBeGreaterThan(Date.now());

    const listed = await api<{ schedules: Schedule[] }>('GET', '/api/schedules');
    expect(listed.schedules.map((item) => item.id)).toEqual(expect.arrayContaining([interval.id, daily.id]));

    await api('DELETE', `/api/schedules/${interval.id}`, undefined);
    await api('DELETE', `/api/schedules/${daily.id}`, undefined);
  });

  it('runs one schedule immediately and records the origin', async () => {
    const schedule = await api<Schedule>('POST', '/api/schedules', { projectId, title: 'run me now', intervalMinutes: 120 });

    const created = await api<{ created: { scheduleId: string; taskId: string; title: string } }>('POST', `/api/schedules/${schedule.id}/run`, {});
    expect(created.created.scheduleId).toBe(schedule.id);
    expect(created.created.title).toBe('run me now');

    const detail = await api<{ task: Task }>('GET', `/api/tasks/${created.created.taskId}`);
    expect(detail.task.origin.startsWith(`schedule:${schedule.id}:`)).toBe(true);
    expect(detail.task.createdBy).toBe('human');
    expect(detail.task.phase).toBe('todo');

    const after = await api<{ schedules: Schedule[] }>('GET', '/api/schedules');
    const updated = after.schedules.find((item) => item.id === schedule.id)!;
    expect(updated.lastRunAt).toBeGreaterThan(0);
    expect(updated.nextRunAt).toBeGreaterThan(updated.lastRunAt!);
    // The card links the newest generated task from /api/schedules.
    expect((updated as Schedule & { lastTaskId?: string | null }).lastTaskId).toBe(created.created.taskId);

    expect(await status('POST', '/api/schedules/sch_missing/run', {})).toBe(404);
    await api('DELETE', `/api/schedules/${schedule.id}`, undefined);
  });

  it('pauses, resumes and switches cadence', async () => {
    const schedule = await api<Schedule>('POST', '/api/schedules', { projectId, title: 'toggle me', intervalMinutes: 10 });

    const paused = await api<Schedule>('PATCH', `/api/schedules/${schedule.id}`, { enabled: false });
    expect(paused.enabled).toBe(false);
    // A paused schedule is never due, not even with force.
    const dueWhilePaused = await api<{ created: unknown[] }>('POST', '/api/schedules/run-due?force=1', {});
    expect(dueWhilePaused.created.length).toBe(0);

    const resumed = await api<Schedule>('PATCH', `/api/schedules/${schedule.id}`, { enabled: true });
    expect(resumed.enabled).toBe(true);

    const toDaily = await api<Schedule>('PATCH', `/api/schedules/${schedule.id}`, { dailyTime: '18:00' });
    expect(toDaily.dailyTime).toBe('18:00');

    const backToInterval = await api<Schedule>('PATCH', `/api/schedules/${schedule.id}`, { dailyTime: null, intervalMinutes: 45 });
    expect(backToInterval.dailyTime).toBeNull();
    expect(backToInterval.intervalMinutes).toBe(45);
    expect(backToInterval.nextRunAt).toBeGreaterThan(Date.now() + 40 * 60_000);

    const edited = await api<Schedule>('PATCH', `/api/schedules/${schedule.id}`, { title: 'renamed', spec: 'new spec', mode: 'run' });
    expect(edited.title).toBe('renamed');
    expect(edited.spec).toBe('new spec');
    expect(edited.mode).toBe('run');

    await api('DELETE', `/api/schedules/${schedule.id}`, undefined);
    expect(await status('PATCH', '/api/schedules/sch_missing', { enabled: true })).toBe(404);
  });

  it('run-due creates one task per enabled schedule', async () => {
    const first = await api<Schedule>('POST', '/api/schedules', { projectId, title: 'due one', intervalMinutes: 5 });
    const second = await api<Schedule>('POST', '/api/schedules', { projectId, title: 'due two', intervalMinutes: 5 });

    const run = await api<{ created: { scheduleId: string; taskId: string }[] }>('POST', '/api/schedules/run-due?force=1', {});
    expect(run.created.map((item) => item.scheduleId)).toEqual(expect.arrayContaining([first.id, second.id]));

    const tasks = await api<{ tasks: Task[] }>('GET', '/api/tasks');
    const list = Array.isArray(tasks) ? (tasks as unknown as Task[]) : tasks.tasks;
    const createdTask = list.find((item) => item.id === run.created[0]!.taskId)!;
    expect(createdTask.createdBy).toBe('mcp');

    await api('DELETE', `/api/schedules/${first.id}`, undefined);
    await api('DELETE', `/api/schedules/${second.id}`, undefined);
  });
});
