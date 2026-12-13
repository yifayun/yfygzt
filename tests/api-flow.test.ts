import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../src/server/index';
import { resolveLocalGit } from '../src/host/local';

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

/** 本机 socket 偶发 ECONNRESET（Windows 上 keep-alive 连接被回收）时重试，最多 3 次。 */
async function apiRetry<T>(method: string, url: string, body?: unknown, attempts = 3): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await api<T>(method, url, body);
    } catch (error) {
      last = error;
      if (!/fetch failed|ECONNRESET|socket hang up|ECONNREFUSED/i.test(String(error))) throw error;
      await sleep(250 * (attempt + 1));
    }
  }
  throw last;
}

async function startMockModel(payload: Record<string, unknown>): Promise<{ modelServer: http.Server; port: number }> {
  const modelServer = http.createServer((request, response) => {
    request.on('data', () => undefined);
    request.on('end', () => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }], usage: { total_tokens: 12 } }));
    });
  });
  await new Promise<void>((resolve) => modelServer.listen(0, '127.0.0.1', () => resolve()));
  return { modelServer, port: (modelServer.address() as AddressInfo).port };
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
  await api('POST', '/api/demo', {});
}, 180_000);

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

  it('imports GitHub issues and accepts external webhook tasks', async () => {
    const issueServer = http.createServer((request, response) => {
      if ((request.url ?? '').includes('/issues')) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify([
            { number: 7, title: 'GitHub issue task', body: 'from issue', html_url: 'https://github.com/acme/demo/issues/7', labels: [] },
          ]),
        );
        return;
      }
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => issueServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (issueServer.address() as AddressInfo).port;
    process.env.GITHUB_API_BASE = `http://127.0.0.1:${port}`;
    try {
      const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
      const project = bootstrap.projects[0]!;
      await api('PATCH', `/api/projects/${project.id}`, { remoteUrl: 'https://github.com/acme/demo' });
      await api('PUT', '/api/github/config', { token: 'ghp_issue_test_token' });
      await api('PUT', '/api/github/issues/config', { projectId: project.id, label: '', enabled: false });

      const synced = await api<{ created: number; skipped: number; error?: string }>('POST', '/api/github/issues/sync', {});
      expect(synced.error).toBeUndefined();
      expect(synced.created).toBe(1);
      const tasks = await api<{ tasks: { id: string; origin: string }[] } | { id: string; origin: string }[]>('GET', '/api/tasks');
      const list = Array.isArray(tasks) ? tasks : tasks.tasks;
      const imported = list.find((item) => item.origin === 'github:https://github.com/acme/demo/issues/7');
      expect(imported).toBeTruthy();

      const again = await api<{ created: number; skipped: number }>('POST', '/api/github/issues/sync', {});
      expect(again.created).toBe(0);
      expect(again.skipped).toBeGreaterThanOrEqual(1);

      await api('PUT', '/api/hooks/config', { secret: 'integration-secret' });
      const hook = await fetch(`${base}/api/hooks/external`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-yfy-secret': 'integration-secret' },
        body: JSON.stringify({ projectId: project.id, title: 'Task from webhook', spec: 'external' }),
      });
      expect(hook.ok).toBe(true);
      const payload = (await hook.json()) as { ok: boolean; task?: { title: string } };
      expect(payload.task?.title).toBe('Task from webhook');
    } finally {
      delete process.env.GITHUB_API_BASE;
      await api('DELETE', '/api/github/config').catch(() => undefined);
      issueServer.close();
    }
  }, 60_000);

  it('amends the build commit message and stores a github token', async () => {
    const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
    const project = bootstrap.projects[0]!;
    const task = await api<{ id: string }>('POST', '/api/tasks', { projectId: project.id, title: '提交信息测试', spec: 'README 增加说明' });
    await api('POST', `/api/tasks/${task.id}/start`, { mode: 'plan' });
    await waitForPhase(task.id, ['confirm']);
    await api('POST', `/api/tasks/${task.id}/confirm`, {});
    await waitForPhase(task.id, ['review']);
    const amended = await api<{ ok: boolean; headSha: string; branch: string }>('POST', `/api/tasks/${task.id}/commit-message`, {
      message: 'amended by integration test',
    });
    expect(amended.ok).toBe(true);
    expect(amended.headSha).toBeTruthy();
    expect(amended.branch).toContain('yfw/');

    const created = await api<{ ok: boolean; checkpoint: { id: string; sha: string } }>('POST', `/api/tasks/${task.id}/checkpoints`, {
      message: 'before test',
    });
    expect(created.ok).toBe(true);
    const listed = await api<{ checkpoints: { id: string; sha: string; message: string }[] }>('GET', `/api/tasks/${task.id}/checkpoints`);
    expect(listed.checkpoints.some((item) => item.id === created.checkpoint.id)).toBe(true);
    const restored = await api<{ ok: boolean; headSha: string }>('POST', `/api/tasks/${task.id}/checkpoints/${created.checkpoint.id}/restore`, {});
    expect(restored.headSha).toBe(created.checkpoint.sha);
    const rewound = await api<{ ok: boolean; task: { phase: string } }>('POST', `/api/tasks/${task.id}/rewind`, { checkpointId: created.checkpoint.id });
    expect(rewound.ok).toBe(true);
    expect(rewound.task.phase).toBe('todo');

    await api('DELETE', '/api/github/config').catch(() => undefined);
    const tree = await api<{ files: string[] }>('GET', `/api/tasks/${task.id}/tree`);
    expect(tree.files).toContain('README.md');
    const file = await api<{ content: string; base64: boolean }>('GET', `/api/tasks/${task.id}/file?path=README.md`);
    expect(file.base64).toBe(false);
    expect(file.content.length).toBeGreaterThan(0);
    const written = await api<{ ok: boolean }>('PUT', `/api/tasks/${task.id}/file`, { path: 'editor-test.md', content: '# editor' });
    expect(written.ok).toBe(true);
    const readBack = await api<{ content: string }>('GET', `/api/tasks/${task.id}/file?path=editor-test.md`);
    expect(readBack.content).toBe('# editor');

    const initial = await api<{ configured: boolean }>('GET', '/api/github/config');
    expect(initial.configured).toBe(false);
    await api('PUT', '/api/github/config', { token: 'ghp_integration_test_token' });
    expect((await api<{ configured: boolean }>('GET', '/api/github/config')).configured).toBe(true);
    await api('DELETE', '/api/github/config');
    expect((await api<{ configured: boolean }>('GET', '/api/github/config')).configured).toBe(false);

    let failed = false;
    try {
      await api('POST', `/api/tasks/${task.id}/pr`, { title: 'test', body: 'test' });
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
  }, 120_000);

  it('runs and merges a task against a secondary repository', async () => {
    const git = await resolveLocalGit();
    expect(git).toBeTruthy();
    const repoPath = path.join(dataDir, 'secondary-repo');
    fs.mkdirSync(repoPath, { recursive: true });
    const run = (...args: string[]) => execFileSync(git!, args, { cwd: repoPath, stdio: 'pipe' });
    run('init', '-b', 'main');
    fs.writeFileSync(path.join(repoPath, 'README.md'), 'secondary base');
    run('add', '-A');
    run('-c', 'user.name=Test', '-c', 'user.email=test@yfy.local', 'commit', '-m', 'base');

    const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
    const project = bootstrap.projects[0]!;
    const secondary = await api<{ id: string; isPrimary: boolean }>('POST', `/api/projects/${project.id}/repos`, {
      name: 'secondary',
      repoPath,
      baseBranch: 'main',
    });
    expect(secondary.isPrimary).toBe(false);
    const task = await api<{ id: string }>('POST', '/api/tasks', {
      projectId: project.id,
      title: 'secondary repo task',
      spec: 'README 增加说明',
      repoId: secondary.id,
    });
    await api('POST', `/api/tasks/${task.id}/start`, {
      mode: 'plan',
      route: { executor: 'mock', runtime: 'mock', tier: 'standard', thinking: 'medium', model: null, signals: [] },
    });
    await waitForPhase(task.id, ['confirm']);
    await api('POST', `/api/tasks/${task.id}/confirm`, {});
    await waitForPhase(task.id, ['review']);
    const detail = await api<{ changes: unknown[] }>('GET', `/api/tasks/${task.id}`);
    expect(detail.changes.length).toBeGreaterThan(0);
    await api('POST', `/api/tasks/${task.id}/done`, { merge: true });
    await waitForPhase(task.id, ['done']);
    const log = execFileSync(git!, ['log', '--oneline'], { cwd: repoPath, stdio: 'pipe' }).toString();
    expect(log).toContain('Merge branch');
  }, 120_000);

  it('pushes a branch and creates a pull request through the GitHub API', async () => {
    const git = await resolveLocalGit();
    expect(git).toBeTruthy();
    const bare = path.join(dataDir, 'bare.git');
    const work = path.join(dataDir, 'pr-work');
    execFileSync(git!, ['init', '--bare', bare], { stdio: 'pipe' });
    fs.mkdirSync(work, { recursive: true });
    const run = (...args: string[]) => execFileSync(git!, args, { cwd: work, stdio: 'pipe' });
    run('init', '-b', 'main');
    fs.writeFileSync(path.join(work, 'README.md'), 'pr base');
    run('add', '-A');
    run('-c', 'user.name=Test', '-c', 'user.email=test@yfy.local', 'commit', '-m', 'base');
    run('remote', 'add', 'origin', bare);
    run('push', '-u', 'origin', 'main');

    const prServer = http.createServer((request, response) => {
      if ((request.url ?? '').includes('/pulls')) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ html_url: 'https://github.com/acme/demo/pull/9', number: 9 }));
        return;
      }
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => prServer.listen(0, '127.0.0.1', () => resolve()));
    process.env.GITHUB_API_BASE = `http://127.0.0.1:${(prServer.address() as AddressInfo).port}`;
    try {
      const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
      const project = bootstrap.projects[0]!;
      await api('PATCH', `/api/projects/${project.id}`, { remoteUrl: 'https://github.com/acme/demo' });
      await api('PUT', '/api/github/config', { token: 'ghp_pr_test_token' });
      const repo = await api<{ id: string }>('POST', `/api/projects/${project.id}/repos`, {
        name: 'pr-work',
        repoPath: work,
        baseBranch: 'main',
      });
      const task = await api<{ id: string }>('POST', '/api/tasks', {
        projectId: project.id,
        title: 'pull request task',
        spec: 'README 增加说明',
        repoId: repo.id,
      });
      await api('POST', `/api/tasks/${task.id}/start`, {
        mode: 'plan',
        route: { executor: 'mock', runtime: 'mock', tier: 'standard', thinking: 'medium', model: null, signals: [] },
      });
      await waitForPhase(task.id, ['confirm']);
      await api('POST', `/api/tasks/${task.id}/confirm`, {});
      await waitForPhase(task.id, ['review']);

      const pr = await api<{ ok: boolean; url: string; number: number }>('POST', `/api/tasks/${task.id}/pr`, {
        title: 'PR from test',
        body: 'body',
      });
      expect(pr.ok).toBe(true);
      expect(pr.number).toBe(9);
      const branches = execFileSync(git!, ['--git-dir', bare, 'branch', '--format=%(refname:short)'], { stdio: 'pipe' }).toString();
      expect(branches).toContain('yfw/');
    } finally {
      delete process.env.GITHUB_API_BASE;
      await api('DELETE', '/api/github/config').catch(() => undefined);
      prServer.close();
    }
  }, 120_000);

  it('imports tasks from Slack, Linear and Jira connectors', async () => {
    const connectorServer = http.createServer((request, response) => {
      const url = request.url ?? '';
      request.on('data', () => undefined);
      request.on('end', () => {
        if (url.includes('/slack/conversations.history')) {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ ok: true, messages: [{ ts: '111.1', text: 'Slack bug report' }] }));
          return;
        }
        if (url.includes('/linear/graphql')) {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(
            JSON.stringify({
              data: { issues: { nodes: [{ identifier: 'ENG-1', title: 'Linear issue', description: 'from linear', url: 'https://linear.app/acme/issue/ENG-1' }] } },
            }),
          );
          return;
        }
        if (url.includes('/jira/rest/api/3/search')) {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ issues: [{ key: 'ABC-1', fields: { summary: 'Jira issue', description: 'from jira' } }] }));
          return;
        }
        response.writeHead(404).end();
      });
    });
    await new Promise<void>((resolve) => connectorServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (connectorServer.address() as AddressInfo).port;
    process.env.SLACK_API_BASE = `http://127.0.0.1:${port}/slack`;
    process.env.LINEAR_API_BASE = `http://127.0.0.1:${port}/linear/graphql`;
    process.env.JIRA_API_BASE = `http://127.0.0.1:${port}/jira`;
    try {
      const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
      const project = bootstrap.projects[0]!;
      await api('PUT', '/api/connectors/config', {
        projectId: project.id,
        slackToken: 'xoxb-test',
        slackChannel: 'C123',
        linearKey: 'lin_test',
        linearTeam: 'team-1',
        jiraDomain: 'acme.atlassian.net',
        jiraEmail: 'bot@acme.test',
        jiraToken: 'jira-token',
        jiraJql: 'project = ABC',
      });
      const config = await api<{ slack: { configured: boolean }; linear: { configured: boolean }; jira: { configured: boolean } }>('GET', '/api/connectors/config');
      expect(config.slack.configured).toBe(true);
      expect(config.linear.configured).toBe(true);
      expect(config.jira.configured).toBe(true);

      const synced = await api<{
        slack: { created: number; error?: string };
        linear: { created: number; error?: string };
        jira: { created: number; error?: string };
      }>('POST', '/api/connectors/sync', {});
      expect(synced.slack.error).toBeUndefined();
      expect(synced.linear.error).toBeUndefined();
      expect(synced.jira.error).toBeUndefined();
      expect(synced.slack.created).toBe(1);
      expect(synced.linear.created).toBe(1);
      expect(synced.jira.created).toBe(1);

      const tasks = await api<{ tasks: { origin: string }[] } | { origin: string }[]>('GET', '/api/tasks');
      const list = Array.isArray(tasks) ? tasks : tasks.tasks;
      expect(list.some((item) => item.origin === 'slack:C123:111.1')).toBe(true);
      expect(list.some((item) => item.origin === 'linear:ENG-1')).toBe(true);
      expect(list.some((item) => item.origin === 'jira:ABC-1')).toBe(true);

      const again = await api<{ slack: { created: number; skipped: number }; linear: { created: number }; jira: { created: number } }>('POST', '/api/connectors/sync', {});
      expect(again.slack.created).toBe(0);
      expect(again.slack.skipped).toBeGreaterThanOrEqual(1);
      expect(again.linear.created).toBe(0);
      expect(again.jira.created).toBe(0);
    } finally {
      delete process.env.SLACK_API_BASE;
      delete process.env.LINEAR_API_BASE;
      delete process.env.JIRA_API_BASE;
      await api('PUT', '/api/connectors/config', { slackToken: '', linearKey: '', jiraToken: '', projectId: '' }).catch(() => undefined);
      connectorServer.close();
    }
  }, 60_000);

  it('reports usage and blocks starts over quota', async () => {
    const usage = await api<{ today: { tokens: number }; month: { tokens: number }; quota: { enabled: boolean } }>('GET', '/api/usage');
    expect(usage.today).toBeTruthy();
    expect(usage.today.tokens).toBeGreaterThan(0);

    const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
    const project = bootstrap.projects[0]!;
    const task = await api<{ id: string }>('POST', '/api/tasks', { projectId: project.id, title: 'quota task', spec: 'README' });
    await api('PATCH', '/api/settings', { usageQuotaEnabled: true, usageDailyTokens: 1 });
    let blocked = false;
    try {
      await api('POST', `/api/tasks/${task.id}/start`, { mode: 'plan' });
    } catch {
      blocked = true;
    }
    expect(blocked).toBe(true);

    await api('PATCH', '/api/settings', { usageQuotaEnabled: false, usageDailyTokens: 0 });
    expect((await api<{ quota: { enabled: boolean } }>('GET', '/api/usage')).quota.enabled).toBe(false);
  }, 60_000);

  it('runs one agent task across multiple repository worktrees', async () => {
    const git = await resolveLocalGit();
    expect(git).toBeTruthy();
    const repoPath = path.join(dataDir, 'multi-repo');
    fs.mkdirSync(repoPath, { recursive: true });
    execFileSync(git!, ['init', '-b', 'main'], { cwd: repoPath, stdio: 'pipe' });
    fs.writeFileSync(path.join(repoPath, 'README.md'), 'multi repo');
    execFileSync(git!, ['add', '-A'], { cwd: repoPath, stdio: 'pipe' });
    execFileSync(git!, ['-c', 'user.name=Test', '-c', 'user.email=test@yfy.local', 'commit', '-m', 'base'], { cwd: repoPath, stdio: 'pipe' });

    const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
    const project = bootstrap.projects[0]!;
    const repos = await api<{ repos: { id: string; name: string; isPrimary: boolean }[] }>('GET', `/api/projects/${project.id}/repos`);
    const secondary = await api<{ id: string; name: string }>('POST', `/api/projects/${project.id}/repos`, { name: 'multi-repo', repoPath, baseBranch: 'main' });
    const primary = repos.repos.find((item) => item.isPrimary)!;

    const task = await api<{ id: string; repoIds: string[] | null }>('POST', '/api/tasks', {
      projectId: project.id,
      title: 'single agent multi repo',
      spec: 'touch both repos',
      repoIds: [primary.id, secondary.id],
    });
    expect(task.repoIds?.sort()).toEqual([primary.id, secondary.id].sort());

    await api('POST', `/api/tasks/${task.id}/start`, {
      mode: 'plan',
      route: { executor: 'mock', runtime: 'mock', tier: 'standard', thinking: 'medium', model: null, signals: [] },
    });
    await waitForPhase(task.id, ['confirm']);

    const tree = await api<{ files: string[] }>('GET', `/api/tasks/${task.id}/tree`);
    expect(tree.files.some((file) => file.startsWith(`${secondary.name}/`))).toBe(true);

    for (const repository of [primary, secondary]) {
      await api('PUT', `/api/tasks/${task.id}/file`, { path: `${repository.id}/.multi-test.md`, content: repository.name });
    }
    await api('POST', `/api/tasks/${task.id}/confirm`, {});
    await waitForPhase(task.id, ['review']);
    const detail = await api<{ changes: { meta?: { repos?: { name: string }[] } }[] }>('GET', `/api/tasks/${task.id}`);
    expect(detail.changes[0]?.meta?.repos?.length).toBe(2);

    const checkpoint = await api<{ checkpoint: { id: string } }>('POST', `/api/tasks/${task.id}/checkpoints`, { message: 'multi checkpoint' });
    const checkpoints = await api<{ checkpoints: { id: string }[] }>('GET', `/api/tasks/${task.id}/checkpoints`);
    expect(checkpoints.checkpoints.some((item) => item.id === checkpoint.checkpoint.id)).toBe(true);
    const restored = await api<{ headSha: string }>('POST', `/api/tasks/${task.id}/checkpoints/${checkpoint.checkpoint.id}/restore`, {});
    expect(restored.headSha).toBeTruthy();
    const amended = await api<{ headSha: string }>('POST', `/api/tasks/${task.id}/commit-message`, { message: 'multi commit message' });
    expect(amended.headSha).toBeTruthy();

    await api('POST', `/api/tasks/${task.id}/done`, { merge: true });
    await waitForPhase(task.id, ['done']);
    expect(fs.existsSync(path.join(repoPath, '.multi-test.md'))).toBe(true);
    const log = execFileSync(git!, ['log', '--oneline'], { cwd: repoPath, stdio: 'pipe' }).toString();
    expect(log).toContain('Merge branch');
  }, 180_000);

  it('applies orca.yaml setup and worktreeinclude files', async () => {
    const git = await resolveLocalGit();
    expect(git).toBeTruthy();
    const repoPath = path.join(dataDir, 'config-repo');
    fs.mkdirSync(repoPath, { recursive: true });
    execFileSync(git!, ['init', '-b', 'main'], { cwd: repoPath, stdio: 'pipe' });
    fs.writeFileSync(path.join(repoPath, 'README.md'), 'config repo');
    fs.writeFileSync(
      path.join(repoPath, 'orca.yaml'),
      'setup:\n  - echo ok > setup-ran.txt\nworktreeinclude:\n  - .env.local\nhooks:\n  onStart:\n    - echo start > hook-start.txt\n  onComplete:\n    - echo done > hook-done.txt\n',
    );
    fs.writeFileSync(path.join(repoPath, '.env.local'), 'INCLUDED=yes');
    execFileSync(git!, ['add', '-A'], { cwd: repoPath, stdio: 'pipe' });
    execFileSync(git!, ['-c', 'user.name=Test', '-c', 'user.email=test@yfy.local', 'commit', '-m', 'base'], { cwd: repoPath, stdio: 'pipe' });

    const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
    const project = bootstrap.projects[0]!;
    const repo = await api<{ id: string }>('POST', `/api/projects/${project.id}/repos`, { name: 'config-repo', repoPath, baseBranch: 'main' });
    const task = await api<{ id: string }>('POST', '/api/tasks', { projectId: project.id, title: 'config task', spec: 'README', repoId: repo.id });
    await api('POST', `/api/tasks/${task.id}/start`, {
      mode: 'plan',
      route: { executor: 'mock', runtime: 'mock', tier: 'standard', thinking: 'medium', model: null, signals: [] },
    });
    await waitForPhase(task.id, ['confirm']);
    await api('POST', `/api/tasks/${task.id}/confirm`, {});
    await waitForPhase(task.id, ['review']);

    const included = await api<{ content: string }>('GET', `/api/tasks/${task.id}/file?path=.env.local`);
    expect(included.content).toBe('INCLUDED=yes');
    const setup = await api<{ content: string }>('GET', `/api/tasks/${task.id}/file?path=setup-ran.txt`);
    expect(setup.content.trim()).toBe('ok');
    const started = await api<{ content: string }>('GET', `/api/tasks/${task.id}/file?path=hook-start.txt`);
    expect(started.content.trim()).toBe('start');
    const completed = await api<{ content: string }>('GET', `/api/tasks/${task.id}/file?path=hook-done.txt`);
    expect(completed.content.trim()).toBe('done');
  }, 120_000);

  it('creates tasks from scheduled automation', async () => {
    const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
    const project = bootstrap.projects[0]!;
    const schedule = await api<{ id: string; nextRunAt: number }>('POST', '/api/schedules', {
      projectId: project.id,
      title: 'Scheduled review',
      spec: 'check the repo',
      intervalMinutes: 5,
      mode: 'plan',
    });
    expect(schedule.nextRunAt).toBeGreaterThan(0);
    const listed = await api<{ schedules: { id: string }[] }>('GET', '/api/schedules');
    expect(listed.schedules.some((item) => item.id === schedule.id)).toBe(true);

    const first = await api<{ created: { taskId: string }[] }>('POST', '/api/schedules/run-due?force=1', {});
    expect(first.created.some((item) => item.taskId)).toBe(true);
    const tasks = await api<{ tasks: { origin: string; title: string }[] } | { origin: string }[]>('GET', '/api/tasks');
    const list = Array.isArray(tasks) ? tasks : (tasks as { tasks: { origin: string }[] }).tasks;
    expect(list.some((item) => item.origin.startsWith(`schedule:${schedule.id}:`))).toBe(true);

    const second = await api<{ created: { taskId: string }[] }>('POST', '/api/schedules/run-due?force=1', {});
    expect(second.created.length).toBe(first.created.length);
    await api('DELETE', `/api/schedules/${schedule.id}`, undefined);
    expect((await api<{ schedules: { id: string }[] }>('GET', '/api/schedules')).schedules.some((item) => item.id === schedule.id)).toBe(false);
  }, 60_000);

  it('serves the web UI remotely with token authentication', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-remote-'));
    // The test must not depend on `npm run build:web` having run first:
    // a minimal static root with the same index marker is enough.
    const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-static-'));
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>');
    const remote = await startServer({ dataDir, port: 0, token: 'remote-secret', seed: false, staticDir });
    try {
      const base = `http://127.0.0.1:${remote.port}`;
      const denied = await fetch(`${base}/api/usage`);
      expect(denied.status).toBe(401);
      const allowed = await fetch(`${base}/api/usage?t=remote-secret`);
      expect(allowed.status).toBe(200);
      const page = await fetch(`${base}/?t=remote-secret`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('<div id="root"');
    } finally {
      await remote.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(staticDir, { recursive: true, force: true });
    }
  }, 60_000);

  it('installs plugins and exposes their templates', async () => {
    const initial = await api<{ installed: unknown[]; catalog: { id: string }[] }>('GET', '/api/plugins');
    expect(initial.installed).toHaveLength(0);
    expect(initial.catalog.map((item) => item.id)).toEqual(expect.arrayContaining(['frontend-pack', 'backend-pack', 'git-pack', 'quality-pack']));

    const quality = await api<{ id: string; enabled: boolean; templates: { title: string }[] }>('POST', '/api/plugins/install', { id: 'quality-pack' });
    expect(quality.templates.length).toBe(2);
    await api('DELETE', '/api/plugins/quality-pack', undefined);

    const installed = await api<{ id: string; enabled: boolean; templates: { title: string }[] }>('POST', '/api/plugins/install', { id: 'frontend-pack' });
    expect(installed.enabled).toBe(true);
    expect(installed.templates.length).toBeGreaterThan(0);
    expect((await api<{ templates: unknown[] }>('GET', '/api/plugins/templates')).templates.length).toBeGreaterThan(0);

    await api('PATCH', '/api/plugins/frontend-pack', { enabled: false });
    expect((await api<{ templates: unknown[] }>('GET', '/api/plugins/templates')).templates).toHaveLength(0);

    await api('DELETE', '/api/plugins/frontend-pack', undefined);
    expect((await api<{ installed: unknown[] }>('GET', '/api/plugins')).installed).toHaveLength(0);
  }, 60_000);

  it('persists the UI density setting', async () => {
    await api('PATCH', '/api/settings', { uiDensity: 'compact' });
    const compact = await api<{ settings: { uiDensity?: string } }>('GET', '/api/bootstrap');
    expect(compact.settings.uiDensity).toBe('compact');
    await api('PATCH', '/api/settings', { uiDensity: 'comfortable' });
    const comfortable = await api<{ settings: { uiDensity?: string } }>('GET', '/api/bootstrap');
    expect(comfortable.settings.uiDensity).toBe('comfortable');
  }, 30_000);

  it('registers and checks remote server instances', async () => {
    const remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-remote-instance-'));
    const remote = await startServer({ dataDir: remoteDir, port: 0, token: 'instance-secret' });
    try {
      const created = await api<{ id: string; hasToken: boolean }>('POST', '/api/remotes', {
        name: 'staging',
        url: `http://127.0.0.1:${remote.port}`,
        token: 'instance-secret',
      });
      expect(created.hasToken).toBe(true);
      const checked = await api<{ ok: boolean; version?: string }>('POST', `/api/remotes/${created.id}/check`, {});
      expect(checked.ok).toBe(true);
      expect(checked.version).toBeTruthy();
      const browsed = await api<{ ok: boolean; projects: unknown[]; tasks: unknown[] }>('GET', `/api/remotes/${created.id}/browse`);
      expect(browsed.ok).toBe(true);
      expect(Array.isArray(browsed.projects)).toBe(true);
      expect(Array.isArray(browsed.tasks)).toBe(true);
      const redirected = await fetch(`${base}/api/remotes/${created.id}/go?path=${encodeURIComponent('/')}`, { redirect: 'manual' });
      expect(redirected.status).toBe(302);
      expect(redirected.headers.get('location')).toContain(`:${remote.port}`);
      const listed = await api<{ servers: { id: string }[] }>('GET', '/api/remotes');
      expect(listed.servers.some((item) => item.id === created.id)).toBe(true);
      await api('DELETE', `/api/remotes/${created.id}`, undefined);
      expect((await api<{ servers: unknown[] }>('GET', '/api/remotes')).servers).toHaveLength(0);
    } finally {
      await remote.close();
      fs.rmSync(remoteDir, { recursive: true, force: true });
    }
  }, 60_000);

  it('installs plugins from a remote registry', async () => {
    const registry = http.createServer((request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify([
          {
            id: 'remote-pack',
            name: 'Remote Pack',
            version: '1.0.0',
            description: 'from registry',
            templates: [{ id: 'remote-template', name: 'Remote template', title: 'Remote task', spec: 'do it' }],
          },
        ]),
      );
    });
    await new Promise<void>((resolve) => registry.listen(0, '127.0.0.1', () => resolve()));
    const port = (registry.address() as AddressInfo).port;
    try {
      const catalog = await api<{ plugins: { id: string }[] }>('GET', `/api/plugins/registry?url=${encodeURIComponent(`http://127.0.0.1:${port}/catalog.json`)}`);
      expect(catalog.plugins.map((item) => item.id)).toContain('remote-pack');
      const installed = await api<{ id: string; templates: unknown[] }>('POST', '/api/plugins/install-manifest', { manifest: catalog.plugins[0] });
      expect(installed.id).toBe('remote-pack');
      expect(installed.templates.length).toBe(1);
      await api('DELETE', '/api/plugins/remote-pack', undefined);
    } finally {
      registry.close();
    }
  }, 60_000);

  it('manages skills and agent memory', async () => {
    const skill = await api<{ id: string; version: number }>('POST', '/api/skills', {
      name: 'React conventions',
      description: 'How we write components',
      content: '# Use function components',
    });
    expect(skill.version).toBe(1);
    const updated = await api<{ version: number }>('PATCH', `/api/skills/${skill.id}`, { content: '# Use function components and hooks' });
    expect(updated.version).toBe(2);
    const versions = await api<{ versions: { version: number }[] }>('GET', `/api/skills/${skill.id}/versions`);
    expect(versions.versions.length).toBe(2);
    const rolled = await api<{ version: number; content: string }>('POST', `/api/skills/${skill.id}/rollback`, { version: 1 });
    expect(rolled.version).toBe(3);
    expect(rolled.content).toContain('function components');
    expect((await api<{ skills: unknown[] }>('GET', '/api/skills')).skills.length).toBeGreaterThan(0);

    const bootstrap = await api<{ agents: { id: string }[] }>('GET', '/api/bootstrap');
    const agentId = bootstrap.agents[0]!.id;
    await api('PUT', `/api/agents/${agentId}/memory`, { content: 'Prefer small diffs' });
    const memory = await api<{ content: string }>('GET', `/api/agents/${agentId}/memory`);
    expect(memory.content).toBe('Prefer small diffs');

    await api('DELETE', `/api/skills/${skill.id}`, undefined);
  }, 60_000);

  it('manages knowledge base entries', async () => {
    const created = await api<{ id: string; title: string; scope: string; tags: string[] }>('POST', '/api/knowledge', {
      title: 'Payment conventions',
      content: 'Settle in idempotent batches.',
      tags: ['payments', 'conventions'],
    });
    expect(created.title).toBe('Payment conventions');
    expect(created.scope).toBe('team');
    expect(created.tags).toEqual(['payments', 'conventions']);

    const updated = await api<{ content: string; tags: string[] }>('PATCH', `/api/knowledge/${created.id}`, { content: 'Settle in idempotent batches, second edition.', tags: ['payments'] });
    expect(updated.content).toContain('second edition');
    expect(updated.tags).toEqual(['payments']);

    const teamOnly = await api<{ entries: { scope: string }[] }>('GET', '/api/knowledge?scope=team');
    expect(teamOnly.entries.every((entry) => entry.scope === 'team')).toBe(true);
    const listed = await api<{ entries: { id: string }[] }>('GET', '/api/knowledge');
    expect(listed.entries.some((entry) => entry.id === created.id)).toBe(true);

    await api('DELETE', `/api/knowledge/${created.id}`, undefined);
    const after = await api<{ entries: { id: string }[] }>('GET', '/api/knowledge');
    expect(after.entries.some((entry) => entry.id === created.id)).toBe(false);
  }, 60_000);

  it('stores project rules for prompt injection', async () => {
    const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
    const projectId = bootstrap.projects[0]!.id;
    expect((await api<{ content: string }>('GET', `/api/projects/${projectId}/rules`)).content).toBe('');
    await api('PUT', `/api/projects/${projectId}/rules`, { content: 'Always run lint before commit.' });
    const saved = await api<{ content: string }>('GET', `/api/projects/${projectId}/rules`);
    expect(saved.content).toContain('lint before commit');
    await api('PUT', `/api/projects/${projectId}/rules`, { content: '' });
  }, 60_000);

  it('switches agent accounts hot', async () => {
    const bootstrap = await api<{ agents: { id: string; model: string | null; accountLabel: string | null }[] }>('GET', '/api/bootstrap');
    const agent = bootstrap.agents[0]!;
    const created = await api<{ id: string }>('POST', `/api/agents/${agent.id}/accounts`, {
      label: '工作账号',
      model: 'account-model',
      quotaRemaining: 12,
    });
    expect(created.id).toBeTruthy();
    const accounts = await api<{ accounts: { id: string; label: string }[] }>('GET', `/api/agents/${agent.id}/accounts`);
    expect(accounts.accounts.find((item) => item.id === created.id)?.label).toBe('工作账号');
    const activated = await api<{ agent: { accountLabel: string; model: string; quotaRemaining: number } }>('POST', `/api/agent-accounts/${created.id}/activate`, {});
    expect(activated.agent.accountLabel).toBe('工作账号');
    expect(activated.agent.model).toBe('account-model');
    expect(activated.agent.quotaRemaining).toBe(12);
    await api('PATCH', `/api/agents/${agent.id}`, { model: agent.model, accountLabel: agent.accountLabel, quotaRemaining: null });
    await api('DELETE', `/api/agent-accounts/${created.id}`, undefined);
    const left = await api<{ accounts: { id: string }[] }>('GET', `/api/agents/${agent.id}/accounts`);
    expect(left.accounts.some((item) => item.id === created.id)).toBe(false);
  }, 60_000);

  it('advances tasks automatically when a topic has autopilot', async () => {
    const topic = await api<{ id: string }>('POST', '/api/topics', { title: 'Autopilot topic' });
    await api('PATCH', `/api/topics/${topic.id}`, { autopilot: true });
    const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
    const chief = await api<{ created: { id: string; topicId?: string | null }[] }>('POST', '/api/chief/messages', { topicId: topic.id, text: '做一个落地页，包含首屏和页脚' });
    const task = (chief.created ?? []).find((item) => item.id);
    if (!task) return;
    expect(task.topicId).toBe(topic.id);
    await api('POST', `/api/tasks/${task.id}/start`, {
      mode: 'plan',
      route: { executor: 'mock', runtime: 'mock', tier: 'standard', thinking: 'medium', model: null, signals: [] },
    });
    const done = await waitForPhase(task.id, ['done', 'failed'], 90_000);
    expect(done.task.phase).toBe('done');
  }, 120_000);

  it('records guest agent answers in a topic', async () => {
    const topic = await api<{ id: string }>('POST', '/api/topics', { title: 'Consult topic' });
    const bootstrap = await api<{ agents: { id: string }[] }>('GET', '/api/bootstrap');
    const agentId = bootstrap.agents[0]!.id;
    const consulted = await api<{ messages: { id: string; role: string; content: string }[] }>('POST', '/api/chief/consult', {
      topicId: topic.id,
      text: '这个功能应该怎么拆分？',
      agentIds: [agentId],
    });
    expect(consulted.messages).toHaveLength(1);
    expect(consulted.messages[0]!.role).toBe('agent');
    expect(consulted.messages[0]!.content.length).toBeGreaterThan(0);
    const history = await api<{ id: string; role: string }[]>('GET', `/api/topics/${topic.id}/messages`);
    expect(history.some((message) => message.role === 'agent')).toBe(true);
  }, 90_000);

  it('stores team drive files and trash', async () => {
    const folder = await api<{ id: string }>('POST', '/api/drive/folder', { name: 'reports' });
    const uploaded = await api<{ id: string }>('POST', '/api/drive/upload', {
      name: 'summary.txt',
      parentId: folder.id,
      mime: 'text/plain',
      dataBase64: Buffer.from('hello drive').toString('base64'),
    });
    const listed = await api<{ items: { id: string; name: string }[] }>('GET', `/api/drive?parentId=${folder.id}`);
    expect(listed.items.some((item) => item.id === uploaded.id)).toBe(true);
    const content = await api<{ base64: string; mime: string }>('GET', `/api/drive/${uploaded.id}/content`);
    expect(Buffer.from(content.base64, 'base64').toString()).toBe('hello drive');
    await api('DELETE', `/api/drive/${uploaded.id}`, undefined);
    const trash = await api<{ items: { id: string }[] }>('GET', '/api/drive?trash=1');
    expect(trash.items.some((item) => item.id === uploaded.id)).toBe(true);
    await api('POST', `/api/drive/${uploaded.id}/restore`, {});
    expect((await api<{ items: { id: string }[] }>('GET', `/api/drive?parentId=${folder.id}`)).items.some((item) => item.id === uploaded.id)).toBe(true);
    await api('DELETE', `/api/drive/${uploaded.id}?forever=1`, undefined);
    await api('DELETE', `/api/drive/${folder.id}?forever=1`, undefined);
  }, 60_000);

  it('completes an OAuth connection and stores the token', async () => {
    const oauthServer = http.createServer((request, response) => {
      request.on('data', () => undefined);
      request.on('end', () => {
        if ((request.url ?? '').startsWith('/token')) {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ access_token: 'oauth-access-token', refresh_token: 'oauth-refresh-token', expires_in: 3600, scope: 'read,write' }));
          return;
        }
        response.writeHead(404).end();
      });
    });
    await new Promise<void>((resolve) => oauthServer.listen(0, '127.0.0.1', () => resolve()));
    const oauthPort = (oauthServer.address() as AddressInfo).port;
    try {
      await api('PUT', '/api/oauth/providers/linear', {
        clientId: 'client-id',
        clientSecret: 'client-secret',
        authUrl: `http://127.0.0.1:${oauthPort}/authorize`,
        tokenUrl: `http://127.0.0.1:${oauthPort}/token`,
        redirectBase: base,
      });
      const providers = await api<{ providers: { id: string; configured: boolean }[] }>('GET', '/api/oauth/providers');
      expect(providers.providers.find((item) => item.id === 'linear')?.configured).toBe(true);
      const started = await api<{ url: string }>('GET', '/api/oauth/linear/start');
      const state = new URL(started.url).searchParams.get('state');
      expect(state).toBeTruthy();
      const callback = await fetch(`${base}/api/oauth/linear/callback?code=test-code&state=${state}`);
      expect(callback.status).toBe(200);
      expect(await callback.text()).toContain('授权成功');
      const connections = await api<{ connections: { provider: string; account: string | null }[] }>('GET', '/api/oauth/connections');
      expect(connections.connections.some((item) => item.provider === 'linear')).toBe(true);
      await api('DELETE', '/api/oauth/connections/linear', undefined);
      expect((await api<{ connections: unknown[] }>('GET', '/api/oauth/connections')).connections).toHaveLength(0);
    } finally {
      oauthServer.close();
    }
  }, 60_000);

  it('lists recent agent runs', async () => {
    const runs = await api<{ runs: { id: string; taskId: string; taskTitle: string; status: string }[] }>('GET', '/api/runs?limit=50');
    expect(runs.runs.length).toBeGreaterThan(0);
    expect(runs.runs[0]!.taskTitle).toBeTruthy();
    const failed = await api<{ runs: { status: string }[] }>('GET', '/api/runs?status=failed');
    expect(failed.runs.every((run) => run.status === 'failed')).toBe(true);
  }, 30_000);

  it('blocks starts when an agent quota is exhausted', async () => {
    const bootstrap = await api<{ projects: { id: string }[]; agents: { id: string }[] }>('GET', '/api/bootstrap');
    const project = bootstrap.projects[0]!;
    const agentId = bootstrap.agents[0]!.id;
    await api('PATCH', `/api/agents/${agentId}`, { quotaRemaining: 0, quotaResetAt: Date.now() + 3600_000, quotaNote: 'test quota' });
    const task = await api<{ id: string }>('POST', '/api/tasks', { projectId: project.id, title: 'quota bound task', spec: 'README', agentId });
    let blocked = false;
    try {
      await api('POST', `/api/tasks/${task.id}/start`, { mode: 'plan' });
    } catch {
      blocked = true;
    }
    expect(blocked).toBe(true);
    await api('PATCH', `/api/agents/${agentId}`, { quotaRemaining: null, quotaResetAt: null, quotaNote: null });
    await api('DELETE', `/api/tasks/${task.id}`, undefined).catch(() => undefined);
  }, 60_000);

  it('accepts bot messages and creates tasks through Chief', async () => {
    const issued = await api<{ token: string }>('POST', '/api/bots/token', {});
    expect(issued.token.length).toBeGreaterThan(20);
    const response = await fetch(`${base}/api/bots/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-yfy-bot-token': issued.token },
      body: JSON.stringify({ text: '做一个落地页，包含首屏和页脚' }),
    });
    expect(response.ok).toBe(true);
    const payload = (await response.json()) as { reply: { content: string }; created: unknown[] };
    expect(payload.reply.content.length).toBeGreaterThan(0);
    expect((await api<{ configured: boolean }>('GET', '/api/bots/config')).configured).toBe(true);
    await api('DELETE', '/api/bots/token', undefined);
    expect((await api<{ configured: boolean }>('GET', '/api/bots/config')).configured).toBe(false);
  }, 60_000);

  it('reads GitHub PR status and submits a review', async () => {
    const github = http.createServer((request, response) => {
      const url = request.url ?? '';
      request.on('data', () => undefined);
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        if (url.includes('/pulls?') || url.includes('/pulls?')) {
          response.end(JSON.stringify([{ number: 12, title: 'Demo PR', html_url: 'https://github.com/acme/demo/pull/12', state: 'open', head: { sha: 'abc123' }, mergeable: true }]));
          return;
        }
        if (url.includes('/pulls/12/reviews')) {
          response.end(JSON.stringify(request.method === 'POST' ? { id: 2, state: 'APPROVED' } : [{ id: 1, state: 'COMMENTED', body: 'LGTM', submitted_at: '2026-01-01T00:00:00Z', user: { login: 'reviewer' } }]));
          return;
        }
        if (url.includes('/check-runs')) {
          response.end(JSON.stringify({ check_runs: [{ name: 'build', status: 'completed', conclusion: 'success' }] }));
          return;
        }
        if (url.includes('/actions/runs')) {
          response.end(JSON.stringify({ workflow_runs: [{ id: 1, name: 'CI', status: 'completed', conclusion: 'success', html_url: 'https://github.com/acme/demo/actions/runs/1' }] }));
          return;
        }
        response.end(JSON.stringify({}));
      });
    });
    await new Promise<void>((resolve) => github.listen(0, '127.0.0.1', () => resolve()));
    const githubPort = (github.address() as AddressInfo).port;
    process.env.GITHUB_API_BASE = `http://127.0.0.1:${githubPort}`;
    try {
      const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
      const project = bootstrap.projects[0]!;
      await api('PATCH', `/api/projects/${project.id}`, { remoteUrl: 'https://github.com/acme/demo' });
      await api('PUT', '/api/github/config', { token: 'ghp_review_test' });
      const task = await api<{ id: string }>('POST', '/api/tasks', { projectId: project.id, title: 'github review task', spec: 'README' });
      await api('POST', `/api/tasks/${task.id}/start`, {
        mode: 'plan',
        route: { executor: 'mock', runtime: 'mock', tier: 'standard', thinking: 'medium', model: null, signals: [] },
      });
      await waitForPhase(task.id, ['confirm']);
      await api('POST', `/api/tasks/${task.id}/confirm`, {});
      await waitForPhase(task.id, ['review']);
      const status = await apiRetry<{ configured: boolean; pull: { number: number } | null; checks: unknown[]; reviews: unknown[] }>('GET', `/api/tasks/${task.id}/github`);
      expect(status.configured).toBe(true);
      expect(status.pull?.number).toBe(12);
      expect(status.checks.length).toBe(1);
      expect(status.reviews.length).toBe(1);
      const reviewed = await apiRetry<{ ok: boolean }>('POST', `/api/tasks/${task.id}/github/review`, { event: 'APPROVE', body: 'ship it' });
      expect(reviewed.ok).toBe(true);
    } finally {
      delete process.env.GITHUB_API_BASE;
      await api('DELETE', '/api/github/config').catch(() => undefined);
      github.close();
    }
  }, 120_000);

  it('lists Linear issues for the connector drawer', async () => {
    let lastQuery = '';
    const linear = http.createServer((request, response) => {
      request.on('data', (chunk) => { lastQuery += String(chunk); });
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ data: { issues: { nodes: [{ identifier: 'ENG-1', title: 'Fix login', description: 'The login page is broken', url: 'https://linear.app/issue/ENG-1' }] } } }));
      });
    });
    await new Promise<void>((resolve) => linear.listen(0, '127.0.0.1', () => resolve()));
    const linearPort = (linear.address() as AddressInfo).port;
    process.env.LINEAR_API_BASE = `http://127.0.0.1:${linearPort}`;
    try {
      await api('PUT', '/api/connectors/config', { linearKey: 'lin_test' });
      const items = await api<{ items: { id: string; title: string }[]; error?: string }>('GET', '/api/connectors/items?provider=linear');
      expect(items.error).toBeUndefined();
      expect(items.items[0]?.id).toBe('ENG-1');
      expect(lastQuery).toContain('issues');
      await api('PUT', '/api/connectors/config', { linearKey: '' });
    } finally {
      delete process.env.LINEAR_API_BASE;
      linear.close();
    }
  }, 60_000);

  it('registers CLI daemon workers', async () => {
    const issued = await api<{ token: string }>('POST', '/api/daemons/token', {});
    expect(issued.token.length).toBeGreaterThan(20);
    const response = await fetch(`${base}/api/daemons/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-yfy-daemon-token': issued.token },
      body: JSON.stringify({ name: 'builder-1', hostname: 'mac-mini', runtimes: { claude: '/usr/local/bin/claude' }, concurrency: 2 }),
    });
    expect(response.ok).toBe(true);
    const listed = await api<{ workers: { id: string; name: string; runtimes: Record<string, string> }[]; configured: boolean }>('GET', '/api/daemons');
    expect(listed.configured).toBe(true);
    const worker = listed.workers.find((item) => item.hostname === undefined || item.name === 'builder-1');
    expect(worker).toBeTruthy();
    await api('DELETE', `/api/daemons/${worker!.id}`, undefined);
    expect((await api<{ workers: unknown[] }>('GET', '/api/daemons')).workers.some((item) => (item as { id: string }).id === worker!.id)).toBe(false);
  }, 30_000);

  it('creates WSL and cloud machine kinds', async () => {
    const wsl = await api<{ machine: { id: string; kind: string }; probe: { ok: boolean } }>('POST', '/api/machines', {
      name: 'WSL Ubuntu',
      kind: 'wsl',
      host: 'Ubuntu',
      workRoot: '/home/test/yifuyun-workspace',
      concurrency: 2,
    });
    expect(wsl.machine.kind).toBe('wsl');
    const cloud = await api<{ machine: { id: string; kind: string }; probe: { ok: boolean } }>('POST', '/api/machines', {
      name: 'Cloud builder',
      kind: 'cloud',
      host: '10.0.0.10',
      user: 'ubuntu',
      authKind: 'password',
      password: 'secret',
      workRoot: '/home/ubuntu/yifuyun-workspace',
      concurrency: 2,
    }).catch(() => null);
    if (cloud) {
      expect(cloud.machine.kind).toBe('cloud');
      await api('DELETE', `/api/machines/${cloud.machine.id}`, undefined);
    }
    await api('DELETE', `/api/machines/${wsl.machine.id}`, undefined);
  }, 60_000);

  it('captures the local desktop for computer use', async () => {
    if (process.platform !== 'win32') return;
    const screen = await api<{ width: number; height: number; base64: string }>('GET', '/api/computer/screen');
    expect(screen.width).toBeGreaterThan(0);
    expect(screen.height).toBeGreaterThan(0);
    expect(screen.base64.length).toBeGreaterThan(1000);
  }, 60_000);

  it('schedules automations at a wall-clock time', async () => {
    const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
    const project = bootstrap.projects[0]!;
    const schedule = await api<{ id: string; dailyTime?: string | null; nextRunAt: number }>('POST', '/api/schedules', {
      projectId: project.id,
      title: 'Daily review',
      spec: 'review yesterday',
      dailyTime: '09:30',
      mode: 'plan',
    });
    expect(schedule.dailyTime).toBe('09:30');
    const next = new Date(schedule.nextRunAt);
    expect(next.getHours()).toBe(9);
    expect(next.getMinutes()).toBe(30);
    await api('DELETE', `/api/schedules/${schedule.id}`, undefined);
  }, 30_000);

  it('registers and removes PWA push subscriptions', async () => {
    const first = await api<{ publicKey: string; subscriptions: number }>('GET', '/api/push/key');
    expect(first.publicKey.length).toBeGreaterThan(20);
    expect((await api<{ publicKey: string }>('GET', '/api/push/key')).publicKey).toBe(first.publicKey);
    const result = await api<{ subscriptions: number }>('POST', '/api/push/subscribe', {
      endpoint: 'https://push.example/sub-1',
      keys: { p256dh: 'p256dh-test', auth: 'auth-test' },
    });
    expect(result.subscriptions).toBe(first.subscriptions + 1);
    const removed = await api<{ subscriptions: number }>('POST', '/api/push/unsubscribe', { endpoint: 'https://push.example/sub-1' });
    expect(removed.subscriptions).toBe(first.subscriptions);
  }, 30_000);

  it('manages team members and roles', async () => {
    const created = await api<{ id: string }>('POST', '/api/members', { name: '测试成员', role: 'viewer' });
    expect(created.id).toBeTruthy();
    const listed = await api<{ members: { id: string; name: string; role: string }[] }>('GET', '/api/members');
    expect(listed.members.find((item) => item.id === created.id)?.role).toBe('viewer');
    await api('DELETE', `/api/members/${created.id}`, undefined);
    expect((await api<{ members: { id: string }[] }>('GET', '/api/members')).members.some((item) => item.id === created.id)).toBe(false);
  }, 30_000);

  it('applies enterprise policy and opt-in telemetry', async () => {
    const initial = await api<{ policy: { telemetry: string; plugins: boolean }; telemetry: { enabled: boolean } }>('GET', '/api/enterprise');
    expect(initial.policy.plugins).toBe(true);
    expect(initial.telemetry.enabled).toBe(false);

    await api('PUT', '/api/enterprise', { telemetryEnabled: true, appBaseUrl: 'https://example.com/' });
    const configured = await api<{ telemetryEnabled: boolean; appBaseUrl: string }>('PUT', '/api/enterprise', { telemetryEnabled: true });
    expect(configured.telemetryEnabled).toBe(true);
    await api('POST', '/api/telemetry/event', { event: 'test.event', props: { ok: true } });
    await api('POST', '/api/telemetry/event', { event: 'test.event' });
    const stats = await api<{ telemetry: { enabled: boolean; total: number; events: Record<string, number> }; appBaseUrl: string }>('GET', '/api/enterprise');
    expect(stats.telemetry.enabled).toBe(true);
    expect(stats.telemetry.events['test.event']).toBe(2);
    expect(stats.appBaseUrl).toBe('https://example.com');

    await api('PUT', '/api/enterprise', { telemetryEnabled: false, appBaseUrl: null });
    const off = await api<{ telemetry: { enabled: boolean } }>('GET', '/api/enterprise');
    expect(off.telemetry.enabled).toBe(false);
  }, 60_000);

  it('stores encrypted team secrets', async () => {
    await api('PUT', '/api/secrets/DEPLOY_TOKEN', { value: 'super-secret', note: 'deploy' });
    const listed = await api<{ secrets: { key: string; note: string | null; cipher?: string }[] }>('GET', '/api/secrets');
    const secret = listed.secrets.find((item) => item.key === 'DEPLOY_TOKEN');
    expect(secret?.note).toBe('deploy');
    expect(secret?.cipher).toBeUndefined();
    await api('DELETE', '/api/secrets/DEPLOY_TOKEN', undefined);
    expect((await api<{ secrets: { key: string }[] }>('GET', '/api/secrets')).secrets.some((item) => item.key === 'DEPLOY_TOKEN')).toBe(false);
  }, 30_000);

  it('races agents and closes the losing attempts', async () => {
    const bootstrap = await api<{ projects: { id: string }[]; agents: { id: string; runtime: string }[] }>('GET', '/api/bootstrap');
    const project = bootstrap.projects[0]!;
    const agents = bootstrap.agents.filter((agent) => agent.runtime === 'mock').slice(0, 3);
    expect(agents.length).toBeGreaterThanOrEqual(2);
    const task = await api<{ id: string }>('POST', '/api/tasks', { projectId: project.id, title: '竞速测试任务', spec: 'README 增加说明' });
    const race = await api<{ group: string; tasks: { id: string; raceLabel: string }[] }>('POST', `/api/tasks/${task.id}/race`, {
      agentIds: agents.map((agent) => agent.id),
      mode: 'plan',
    });
    expect(race.tasks).toHaveLength(agents.length);
    await api('POST', `/api/tasks/${race.tasks[0]!.id}/race/choose`, {});
    const tasks = await api<{ tasks: { id: string; raceGroup: string | null; phase: string }[] } | { id: string; raceGroup: string | null; phase: string }[]>('GET', '/api/tasks');
    const list = Array.isArray(tasks) ? tasks : tasks.tasks;
    const group = list.filter((item) => item.raceGroup === race.group);
    expect(group).toHaveLength(agents.length);
    const winner = group.find((item) => item.id === race.tasks[0]!.id)!;
    expect(winner.phase).not.toBe('closed');
    expect(group.filter((item) => item.phase === 'closed')).toHaveLength(agents.length - 1);
  });

  it('routes through the decision model when one is configured', async () => {
    const valid = await startMockModel({ tier: 'heavy', runtime: 'mock', thinking: 'high', splitPlanBuild: true, aiReview: true, reason: '模型认为需要深度执行' });
    try {
      await api('POST', '/api/providers', {
        name: 'Mock model',
        baseUrl: `http://127.0.0.1:${valid.port}/v1`,
        model: 'mock-model',
        apiKey: 'test-key',
      });
      await api('PATCH', '/api/settings', { routerMode: 'llm' });

      const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
      const task = await api<{ id: string }>('POST', '/api/tasks', {
        projectId: bootstrap.projects[0]!.id,
        title: '模型路由验证',
        spec: '验证决策模型可以覆盖规则路由。',
      });
      const route = await api<{ decidedBy: string; reasonCode: string; tier: string; thinking: string; runtime: string }>(
        'POST',
        `/api/tasks/${task.id}/route`,
        {},
      );
      expect(route.decidedBy).toBe('llm');
      expect(route.reasonCode).toBe('llm-decided');
      expect(route.tier).toBe('heavy');
      expect(route.thinking).toBe('high');
      expect(route.runtime).toBe('mock');
    } finally {
      valid.modelServer.close();
    }

    const invalid = await startMockModel({ tier: 'heavy', runtime: 'cli:codex', reason: '不可用的执行器' });
    try {
      const providers = await api<{ id: string; name: string }[]>('GET', '/api/providers');
      const mock = providers.find((provider) => provider.name === 'Mock model');
      if (mock) {
        await api('PATCH', `/api/providers/${mock.id}`, { baseUrl: `http://127.0.0.1:${invalid.port}/v1` });
      }
      const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
      const task = await api<{ id: string }>('POST', '/api/tasks', {
        projectId: bootstrap.projects[0]!.id,
        title: '模型路由回退验证',
        spec: '模型给出不可用执行器时应回退。',
      });
      const route = await api<{ decidedBy: string; reasonCode: string }>('POST', `/api/tasks/${task.id}/route`, {});
      expect(route.decidedBy).toBe('heuristic');
      expect(route.reasonCode).toBe('llm-failed');
    } finally {
      invalid.modelServer.close();
      await api('PATCH', '/api/settings', { routerMode: 'heuristic' });
      const providers = await api<{ id: string; name: string }[]>('GET', '/api/providers');
      for (const provider of providers.filter((item) => item.name === 'Mock model')) {
        await api('DELETE', `/api/providers/${provider.id}`);
      }
    }
  }, 90_000);

  it('runs a task through the OpenAI-compatible API executor with tools', async () => {
    let calls = 0;
    const bodies: string[] = [];
    const apiModel = http.createServer((request, response) => {
      request.on('data', (chunk) => bodies.push(String(chunk)));
      request.on('end', () => {
        calls += 1;
        const message =
          calls === 1
            ? {
                content: '',
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'write_file',
                      arguments: JSON.stringify({ path: 'docs/api-runner.md', content: '# API runner\n\nwritten by the mock model.\n' }),
                    },
                  },
                ],
              }
            : { content: '已写入 docs/api-runner.md。' };
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message }], usage: { total_tokens: 20 } }));
      });
    });
    await new Promise<void>((resolve) => apiModel.listen(0, '127.0.0.1', () => resolve()));
    const port = (apiModel.address() as AddressInfo).port;
    const skill = await api<{ id: string }>('POST', '/api/skills', { name: 'Prompt skill', content: 'Always mention PROMPT_SKILL_TOKEN' });
    const knowledge = await api<{ id: string }>('POST', '/api/knowledge', { title: 'Prompt knowledge', content: 'Always mention KNOWLEDGE_TOKEN' });
    try {
      await api('POST', '/api/providers', {
        name: 'API executor mock',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'deepseek-chat',
        apiKey: 'test-key',
      });
      const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
      const task = await api<{ id: string }>('POST', '/api/tasks', {
        projectId: bootstrap.projects[0]!.id,
        title: 'API 执行器写文件',
        spec: '通过 API 执行器写一份 docs/api-runner.md。',
      });
      const route = {
        tier: 'light',
        executor: 'api',
        runtime: 'api:openai',
        model: 'deepseek-chat',
        thinking: 'low',
        splitPlanBuild: false,
        aiReview: false,
        reason: '测试 API 执行器',
        reasonCode: 'user-override',
        signals: [],
        score: 10,
        decidedBy: 'user',
      };
      await api('POST', `/api/tasks/${task.id}/start`, { mode: 'run', route });
      const review = await waitForPhase(task.id, ['review'], 60_000);
      if (review.task.phase !== 'review') {
        const failed = await api<{ runs: { kind: string; error: string | null }[] }>('GET', `/api/tasks/${task.id}`);
        throw new Error(`expected review, got ${review.task.phase}: ${failed.runs.map((run) => run.error).join(' | ')}`);
      }
      const detail = await api<{ changes: { meta: { files: { path: string }[] } }[]; runs: { kind: string; executor: string }[] }>(
        'GET',
        `/api/tasks/${task.id}`,
      );
      const paths = detail.changes[0]!.meta.files.map((file) => file.path);
      expect(paths).toContain('docs/api-runner.md');
      expect(detail.runs.some((run) => run.kind === 'build' && run.executor === 'api')).toBe(true);
      expect(calls).toBeGreaterThanOrEqual(2);
      expect(bodies.some((body) => body.includes('KNOWLEDGE_TOKEN'))).toBe(true);
    } finally {
      apiModel.close();
      await api('DELETE', `/api/knowledge/${knowledge.id}`, undefined);
      const providers = await api<{ id: string; name: string }[]>('GET', '/api/providers');
      for (const provider of providers.filter((item) => item.name === 'API executor mock')) {
        await api('DELETE', `/api/providers/${provider.id}`);
      }
    }
  }, 120_000);

  it('lets the API executor call tools on an outbound MCP connection', async () => {
    const mcpConfig = await api<{ token: string; url: string }>('GET', '/api/mcp');
    const connection = await api<{ id: string }>('POST', '/api/connections', {
      name: 'Self',
      url: mcpConfig.url,
      token: mcpConfig.token,
    });

    let calls = 0;
    const model = http.createServer((request, response) => {
      request.on('data', () => undefined);
      request.on('end', () => {
        calls += 1;
        const message =
          calls === 1
            ? {
                content: '',
                tool_calls: [
                  {
                    id: 'call_mcp',
                    type: 'function',
                    function: {
                      name: 'mcp__self__task_create',
                      arguments: JSON.stringify({ title: '由 MCP 工具创建的任务', spec: '来自出站 MCP 连接' }),
                    },
                  },
                ],
              }
            : { content: '# 计划\n\n通过 MCP 创建了任务。' };
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message }], usage: { total_tokens: 15 } }));
      });
    });
    await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', () => resolve()));
    const port = (model.address() as AddressInfo).port;
    try {
      const provider = await api<{ id: string }>('POST', '/api/providers', {
        name: 'MCP E2E',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'mock',
        apiKey: 'test-key',
      });
      const bootstrap = await api<{ projects: { id: string }[] }>('GET', '/api/bootstrap');
      const task = await api<{ id: string }>('POST', '/api/tasks', {
        projectId: bootstrap.projects[0]!.id,
        title: 'API 执行器通过 MCP 建任务',
        spec: '验证出站 MCP 工具调用。',
      });
      const route = {
        tier: 'light',
        executor: 'api',
        runtime: 'api:openai',
        model: 'mock',
        thinking: 'low',
        splitPlanBuild: false,
        aiReview: false,
        reason: 'MCP E2E',
        reasonCode: 'user-override',
        signals: [],
        score: 10,
        decidedBy: 'user',
      };
      await api('POST', `/api/tasks/${task.id}/start`, { mode: 'plan', route });
      const result = await waitForPhase(task.id, ['confirm'], 60_000);
      expect(result.task.phase).toBe('confirm');
      const tasks = await api<{ id: string; title: string }[]>('GET', '/api/tasks');
      const created = tasks.find((item) => item.title === '由 MCP 工具创建的任务');
      expect(created).toBeTruthy();
      expect(calls).toBeGreaterThanOrEqual(2);
      if (created) await api('DELETE', `/api/tasks/${created.id}`);
      await api('DELETE', `/api/tasks/${task.id}`);
      await api('DELETE', `/api/providers/${provider.id}`);
    } finally {
      model.close();
      await api('DELETE', `/api/connections/${connection.id}`);
    }
  }, 120_000);

  it('lets the model plan Chief topics and assign agents', async () => {
    const model = await startMockModel({
      tasks: [
        { title: '模型拆分任务 A', spec: '模型给出的规格 A', agent: '前端工程师' },
        { title: '模型拆分任务 B', spec: '', agent: '不存在的 Agent' },
      ],
    });
    try {
      await api('POST', '/api/providers', {
        name: 'Chief mock',
        baseUrl: `http://127.0.0.1:${model.port}/v1`,
        model: 'mock-model',
        apiKey: 'test-key',
      });
      const topics = await api<{ id: string }[]>('GET', '/api/topics');
      const reply = await api<{ created: { title: string; agentId: string | null; createdBy: string }[]; messages: unknown[] }>(
        'POST',
        '/api/chief/messages',
        { topicId: topics[0]!.id, text: '把站点做成支持评论与搜索的博客' },
      );
      expect(reply.created.length).toBe(2);
      expect(reply.created[0]!.title).toBe('模型拆分任务 A');
      expect(reply.created[0]!.createdBy).toBe('chief');
      expect(reply.created[1]!.title).toBe('模型拆分任务 B');
      expect(reply.created[1]!.agentId).toBeTruthy();
    } finally {
      model.modelServer.close();
      const providers = await api<{ id: string; name: string }[]>('GET', '/api/providers');
      for (const provider of providers.filter((item) => item.name === 'Chief mock')) {
        await api('DELETE', `/api/providers/${provider.id}`);
      }
    }
  }, 90_000);

  it('exposes editable runtime templates and persists overrides', async () => {
    const list = await api<{ presets: { id: string; args: string[]; overridden: boolean }[] }>('GET', '/api/runtimes');
    expect(list.presets.length).toBeGreaterThanOrEqual(24);
    const dsh = list.presets.find((preset) => preset.id === 'cli:dsh');
    expect(dsh?.args).toEqual(['--profile', 'headless', '-']);

    await api('PUT', '/api/runtimes/cli:dsh', { args: '--profile headless -' });
    const after = await api<{ presets: { id: string; overridden: boolean }[] }>('GET', '/api/runtimes');
    expect(after.presets.find((preset) => preset.id === 'cli:dsh')?.overridden).toBe(true);

    await api('PUT', '/api/runtimes/cli:dsh', { reset: true });
    const reset = await api<{ presets: { id: string; overridden: boolean }[] }>('GET', '/api/runtimes');
    expect(reset.presets.find((preset) => preset.id === 'cli:dsh')?.overridden).toBe(false);
  }, 60_000);

  it('browses directories and fetches provider models', async () => {
    const bootstrap = await api<{ machines: { id: string; kind: string }[] }>('GET', '/api/bootstrap');
    const local = bootstrap.machines.find((machine) => machine.kind === 'local')!;
    const browse = await api<{ path: string; dirs: { name: string; path: string }[]; isRepo: boolean }>(
      'GET',
      `/api/machines/${local.id}/browse?path=${encodeURIComponent(dataDir)}`,
    );
    expect(browse.path).toBe(dataDir);
    expect(Array.isArray(browse.dirs)).toBe(true);

    const modelServer = http.createServer((request, response) => {
      if ((request.url ?? '').endsWith('/models')) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ data: [{ id: 'model-a' }, { id: 'model-b' }] }));
        return;
      }
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => modelServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (modelServer.address() as AddressInfo).port;
    try {
      const provider = await api<{ id: string }>('POST', '/api/providers', {
        name: '模型列表渠道',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'model-a',
        apiKey: 'test-key',
      });
      const direct = await api<{ models: string[] }>('POST', '/api/providers/models', {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        apiKey: 'test-key',
      });
      expect(direct.models).toEqual(['model-a', 'model-b']);
      const stored = await api<{ models: string[] }>('POST', '/api/providers/models', {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        providerId: provider.id,
      });
      expect(stored.models).toContain('model-a');
      await api('DELETE', `/api/providers/${provider.id}`);
    } finally {
      modelServer.close();
    }
  }, 60_000);

  it('deletes topics and projects and tests API channels', async () => {
    const topic = await api<{ id: string }>('POST', '/api/topics', { title: '待删除话题' });
    await api('POST', '/api/chief/messages', { topicId: topic.id, text: '这条消息会随话题一起删除' });
    await api('DELETE', `/api/topics/${topic.id}`);
    const topics = await api<{ id: string }[]>('GET', '/api/topics');
    expect(topics.some((item) => item.id === topic.id)).toBe(false);

    const bootstrap = await api<{ machines: { id: string; kind: string }[]; projects: { repoPath: string }[] }>('GET', '/api/bootstrap');
    const local = bootstrap.machines.find((machine) => machine.kind === 'local')!;
    const project = await api<{ id: string }>('POST', '/api/projects', {
      name: '待删除项目',
      machineId: local.id,
      repoPath: bootstrap.projects[0]!.repoPath,
      baseBranch: 'main',
      mergeStrategy: 'merge',
    });
    const task = await api<{ id: string }>('POST', '/api/tasks', { projectId: project.id, title: '项目里的任务', spec: '删除项目时应一起清理' });
    await api('DELETE', `/api/projects/${project.id}`);
    const projects = await api<{ id: string }[]>('GET', '/api/projects');
    expect(projects.some((item) => item.id === project.id)).toBe(false);
    const tasks = await api<{ id: string }[]>('GET', '/api/tasks');
    expect(tasks.some((item) => item.id === task.id)).toBe(false);

    const model = await startMockModel({ choices: [{ message: { content: 'OK' } }] });
    try {
      const provider = await api<{ id: string }>('POST', '/api/providers', {
        name: '渠道测试',
        baseUrl: `http://127.0.0.1:${model.port}/v1`,
        model: 'mock-model',
        apiKey: 'test-key',
      });
      const tested = await api<{ ok: boolean; model?: string }>('POST', `/api/providers/${provider.id}/test`, {});
      expect(tested.ok).toBe(true);
      await api('DELETE', `/api/providers/${provider.id}`);
    } finally {
      model.modelServer.close();
    }
  }, 90_000);

  it('exports topics and tasks and compacts old messages', async () => {
    const topic = await api<{ id: string; title: string }>('POST', '/api/topics', { title: '导出与压缩测试' });
    for (let index = 0; index < 4; index += 1) {
      await api('POST', '/api/chief/messages', { topicId: topic.id, text: `第 ${index} 条测试消息，用来验证压缩` });
    }
    const markdown = await fetch(`${base}/api/topics/${topic.id}/export?format=md`).then((response) => response.text());
    expect(markdown).toContain(topic.title);
    expect(markdown).toContain('## 对话');

    const compacted = await api<{ compacted: boolean; hidden: number }>('POST', `/api/topics/${topic.id}/compact`, { keep: 4 });
    expect(compacted.compacted).toBe(true);
    expect(compacted.hidden).toBeGreaterThan(0);

    const messages = await api<{ role: string; kind: string; hidden?: boolean }[]>('GET', `/api/topics/${topic.id}/messages`);
    expect(messages.some((message) => message.kind === 'digest')).toBe(true);
    expect(messages.every((message) => !message.hidden)).toBe(true);

    const raw = await api<{ messages: { hidden?: boolean }[] }>('GET', `/api/topics/${topic.id}/export?format=json`);
    expect(raw.messages.some((message) => message.hidden)).toBe(true);

    const tasks = await api<{ id: string; seq: number }[]>('GET', '/api/tasks');
    const taskMarkdown = await fetch(`${base}/api/tasks/${tasks[0]!.id}/export?format=md`).then((response) => response.text());
    expect(taskMarkdown).toContain(`# #${tasks[0]!.seq}`);
  }, 60_000);

  it('configures the built-in Yunapi relay for decision model and agents', async () => {
    const before = await api<{ agents: { id: string; runtime: string; providerId: string | null }[]; settings: { routerMode: string } }>('GET', '/api/bootstrap');
    const result = await api<{
      provider: { id: string; name: string; baseUrl: string; model: string; hasKey: boolean };
      agentsUpdated: number;
      settings: { routerMode: string; routerProviderId: string | null };
      test: { ok: boolean } | null;
    }>('POST', '/api/providers/yunapi', {
      apiKey: 'sk-test-yunapi',
      model: 'gpt-4o-mini',
      useAsDecision: true,
      applyToAgents: true,
      test: false,
    });
    expect(result.provider.name).toBe('Yunapi');
    expect(result.provider.baseUrl).toBe('https://api.yunapi.sbs/v1');
    expect(result.provider.hasKey).toBe(true);
    expect(result.settings.routerMode).toBe('llm');
    expect(result.settings.routerProviderId).toBe(result.provider.id);
    expect(result.agentsUpdated).toBeGreaterThan(0);
    expect(result.test).toBeNull();
    const usage = await api<{ totalTokens: number; byAgent: { id: string }[] }>('GET', '/api/usage');
    expect(Array.isArray(usage.byAgent)).toBe(true);
    expect(typeof usage.totalTokens).toBe('number');

    const after = await api<{
      agents: { id: string; runtime: string; providerId: string | null }[];
      providers: { id: string; baseUrl: string }[];
      settings: { routerMode: string; routerProviderId: string | null };
    }>('GET', '/api/bootstrap');
    expect(after.settings.routerMode).toBe('llm');
    expect(after.settings.routerProviderId).toBe(result.provider.id);
    expect(after.providers.some((provider) => provider.baseUrl === 'https://api.yunapi.sbs/v1')).toBe(true);
    const mockOrApi = after.agents.filter((agent) => !agent.runtime.startsWith('cli:'));
    expect(mockOrApi.length).toBeGreaterThan(0);
    expect(mockOrApi.every((agent) => agent.runtime === 'api:openai' && agent.providerId === result.provider.id)).toBe(true);
    void before;
  }, 60_000);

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
