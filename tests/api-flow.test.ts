import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../src/server/index';

let server: RunningServer;
let base: string;
let dataDir: string;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(base + url, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${url} → ${response.status}: ${await response.text()}`);
  return (await response.json()) as T;
}

async function waitForPhase(taskId: string, phases: string[], timeoutMs = 45_000): Promise<{ task: { phase: string; lastError?: string } }> {
  const started = Date.now();
  let last: { task: { phase: string; lastError?: string } } | null = null;
  while (Date.now() - started < timeoutMs) {
    last = await api<typeof last>('GET', `/api/tasks/${taskId}`);
    if (phases.includes(last!.task.phase)) return last!;
    if (last!.task.phase === 'failed') return last!;
    await sleep(400);
  }
  throw new Error(`timeout waiting for ${phases.join('|')}, last=${last?.task.phase} ${last?.task.lastError ?? ''}`);
}

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-api-'));
  server = await startServer({ dataDir, port: 0, staticDir: null, seed: true, token: null });
  base = `http://127.0.0.1:${server.port}`;
}, 120_000);

afterAll(async () => {
  await server?.close();
  if (process.env.YFY_KEEP_TEST_DATA === '1') {
    console.log('[test] kept data dir', dataDir);
    return;
  }
  // Windows keeps git/pack files locked for a moment after the server closes.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
      return;
    } catch {
      await sleep(300);
    }
  }
});

describe('API integration', () => {
  it('runs a task from backlog to a merged done state', async () => {
    const bootstrap = await api<{ projects: { id: string; repoPath: string; machineId: string }[]; tasks?: unknown }>('GET', '/api/bootstrap');
    expect(bootstrap.projects.length).toBeGreaterThan(0);
    const projectId = bootstrap.projects[0]!.id;

    const task = await api<{ id: string; seq: number }>('POST', '/api/tasks', {
      projectId,
      title: '集成测试任务',
      spec: '新增一份测试文档并更新 README。\n\n验收：\n- 文档存在\n- diff 可见',
    });
    expect(task.id).toBeTruthy();

    await api('POST', `/api/tasks/${task.id}/start`, { mode: 'plan' });
    const confirm = await waitForPhase(task.id, ['confirm']);
    if (confirm.task.phase !== 'confirm') {
      const failed = await api<{ runs: { kind: string; error: string | null }[] }>('GET', `/api/tasks/${task.id}`);
      const runError = failed.runs.map((run) => `${run.kind}: ${run.error ?? 'ok'}`).join(' | ');
      throw new Error(`expected confirm, got ${confirm.task.phase}: ${confirm.task.lastError ?? '(no error)'} (${runError})`);
    }

    const detailWithPlan = await api<{ plans: unknown[] }>('GET', `/api/tasks/${task.id}`);
    expect(detailWithPlan.plans.length).toBeGreaterThan(0);

    await api('POST', `/api/tasks/${task.id}/confirm`, {});
    const review = await waitForPhase(task.id, ['review']);
    expect(review.task.phase).toBe('review');

    const detail = await api<{ changes: { meta: { files: { path: string }[] } }[] }>('GET', `/api/tasks/${task.id}`);
    expect(detail.changes.length).toBeGreaterThan(0);
    expect(detail.changes[0]!.meta.files.length).toBeGreaterThan(0);

    const diff = await api<{ patch: string }>('GET', `/api/tasks/${task.id}/diff`);
    expect(diff.patch).toContain('diff --git');

    await api('POST', `/api/tasks/${task.id}/done`, { merge: true });
    const done = await waitForPhase(task.id, ['done'], 30_000);
    expect(done.task.phase).toBe('done');

    const final = await api<{ runs: { kind: string; status: string }[] }>('GET', `/api/tasks/${task.id}`);
    const kinds = final.runs.map((run) => `${run.kind}:${run.status}`);
    expect(kinds).toContain('plan:done');
    expect(kinds).toContain('build:done');
    expect(kinds).toContain('merge:done');
  }, 120_000);

  it('serves the MCP endpoint with a bearer token', async () => {
    const config = await api<{ token: string; tools: string[] }>('GET', '/api/mcp');
    expect(config.tools).toContain('board_list');

    const call = async (payload: unknown, token = config.token) => {
      const response = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };

    const unauthorized = await call({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'bad-token');
    expect(unauthorized.status).toBe(401);

    const init = await call({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    expect(init.status).toBe(200);
    expect((init.body.result as { serverInfo: { name: string } }).serverInfo.name).toBe('yifuyun-workspace');

    const list = await call({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const tools = (list.body.result as { tools: { name: string }[] }).tools.map((tool) => tool.name);
    expect(tools).toEqual(expect.arrayContaining(['board_list', 'task_create', 'task_start', 'task_complete']));

    const board = await call({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'board_list', arguments: {} } });
    const text = (board.body.result as { content: { text: string }[] }).content[0]!.text;
    expect(JSON.parse(text).total).toBeGreaterThan(0);
  }, 60_000);
});
