import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startServer, type RunningServer } from '../src/server/index';

/**
 * Checkpoint endpoints back the task page's "检查点" dialog. Creating a real
 * checkpoint needs a git worktree (covered by the git-backed API tests), so this
 * file verifies the read path and the error contract.
 */

let server: RunningServer;
let base = '';
let projectId = '';
let taskId = '';

async function call(method: string, url: string, body?: unknown): Promise<Response> {
  return fetch(base + url, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-checkpoints-'));
  server = await startServer({ dataDir, port: 0, staticDir: null, seed: true, token: null });
  base = `http://127.0.0.1:${server.port}`;
  const demo = (await (await call('POST', '/api/demo', {})).json()) as { projectId: string | null };
  projectId = demo.projectId ?? '';
  const tasks = (await (await call('GET', '/api/tasks')).json()) as { id: string; projectId: string }[];
  taskId = tasks.find((task) => task.projectId === projectId)?.id ?? '';
}, 120_000);

afterAll(async () => {
  await server?.close();
});

describe('task checkpoints', () => {
  test('refuses checkpoints for a task that has no worktree yet', async () => {
    expect(projectId).not.toBe('');
    expect(taskId).not.toBe('');
    // The demo task has never been started, so there is no git worktree to snapshot.
    const response = await call('GET', `/api/tasks/${taskId}/checkpoints`);
    expect(response.status).toBe(409);
    const payload = (await response.json()) as { error: string; detail?: string };
    expect(payload.error.length).toBeGreaterThan(0);
  });

  test('reports a conflict for checkpoints on an unknown task', async () => {
    const list = await call('GET', '/api/tasks/task_missing/checkpoints');
    expect(list.status).toBe(409);
    expect((await list.json()) as { error: string }).toHaveProperty('error');

    const create = await call('POST', '/api/tasks/task_missing/checkpoints', { message: 'before refactor' });
    expect(create.status).toBe(409);
    expect((await create.json()) as { error: string }).toHaveProperty('error');
  });

  test('reports a conflict for checkpoint diff and per-file restore without a worktree', async () => {
    const diff = await call('GET', `/api/tasks/${taskId}/checkpoints/1/diff`);
    expect(diff.status).toBe(409);
    expect((await diff.json()) as { error: string }).toHaveProperty('error');

    const missingFile = await call('POST', `/api/tasks/${taskId}/checkpoints/1/restore-file`, {});
    expect(missingFile.status).toBe(400);
    expect((await missingFile.json()) as { error: string }).toHaveProperty('error');

    const restore = await call('POST', `/api/tasks/${taskId}/checkpoints/1/restore-file`, { file: 'src/index.ts' });
    expect(restore.status).toBe(409);
    const payload = (await restore.json()) as { error: string };
    expect(payload.error.length).toBeGreaterThan(0);
  });
});
