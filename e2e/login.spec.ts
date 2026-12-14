import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { startServer, type RunningServer } from '../src/server/index';

/**
 * Browser sign-in and role limits, against a token-protected server.
 *
 * The shared `webServer` in playwright.config.ts runs without a token (so the
 * other specs act as the local owner). Here the token is set on purpose: a
 * plain browser then has no identity, which is exactly the situation the login
 * card exists for.
 */
let server: RunningServer;
let base = '';
const TOKEN = 'e2e-owner-token';

test.beforeAll(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-e2e-login-'));
  server = await startServer({ dataDir, port: 0, staticDir: path.join(process.cwd(), 'dist', 'web'), seed: true, token: TOKEN, host: '127.0.0.1' });
  base = `http://127.0.0.1:${server.port}`;

  const owner = (url: string, init: RequestInit = {}) =>
    fetch(base + url, { ...init, headers: { ...(init.headers ?? {}), 'x-yfy-token': TOKEN } });
  const json = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  await owner('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tourCompleted: true }) });
  await owner('/api/members', json({ name: 'E2E Viewer', role: 'viewer', username: 'e2eviewer', password: 'viewer-pass-1' }));
  await owner('/api/members', json({ name: 'E2E Admin', role: 'admin', username: 'e2eadmin', password: 'admin-pass-12' }));
});

test.afterAll(async () => {
  await server?.close();
});

test('a browser without a session sees the sign-in card', async ({ page }) => {
  await page.goto(base);
  await expect(page.getByText(/登录易付云工作台|Sign in to Yifun Workspace/)).toBeVisible();
  await expect(page.getByText(/没有账号|No account yet/)).toBeVisible();
});

test('a wrong password is rejected without leaking which part failed', async ({ page }) => {
  await page.goto(base);
  const username = page.locator('input[autocomplete="username"]');
  const password = page.locator('input[type="password"]');
  await username.fill('e2eadmin');
  await password.fill('definitely-wrong');
  await page.getByRole('button', { name: /登录|Sign in/ }).click();
  await expect(page.getByText(/用户名或密码不正确|Wrong username or password/)).toBeVisible();

  // Also confirm an unknown user shows the same message.
  await username.fill('ghost-user');
  await password.fill('whatever-1234');
  await page.getByRole('button', { name: /登录|Sign in/ }).click();
  await expect(page.getByText(/用户名或密码不正确|Wrong username or password/)).toBeVisible();
});

test('a viewer can sign in, browse the board, and is refused writes', async ({ page }) => {
  await page.goto(base);
  await page.locator('input[autocomplete="username"]').fill('e2eviewer');
  await page.locator('input[type="password"]').fill('viewer-pass-1');
  await page.getByRole('button', { name: /登录|Sign in/ }).click();

  // The shell renders: the rail is there with the account badge for the viewer.
  await expect(page.getByRole('navigation')).toBeVisible({ timeout: 20_000 });
  const session = await page.evaluate(async (origin) => {
    const response = await fetch(`${origin}/api/auth/session`, {
      headers: { 'x-yfy-session': localStorage.getItem('yfy.session') ?? '' },
    });
    return (await response.json()) as { identity: { name: string; role: string; owner: boolean } | null };
  }, base);
  expect(session.identity).toMatchObject({ name: 'E2E Viewer', role: 'viewer', owner: false });

  // A write from the page context is refused with the viewer message.
  const refused = await page.evaluate(async (origin) => {
    const response = await fetch(`${origin}/api/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-yfy-session': localStorage.getItem('yfy.session') ?? '' },
      body: JSON.stringify({ title: 'should not exist' }),
    });
    return { status: response.status, body: (await response.json()) as { error?: string } };
  }, base);
  expect(refused.status).toBe(403);
  expect(refused.body.error).toMatch(/只能查看|read only|viewer/i);

  // Reloading keeps the viewer signed in (the session survives a refresh).
  await page.reload();
  await expect(page.getByRole('navigation')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/登录易付云工作台|Sign in to Yifun Workspace/)).toHaveCount(0);
});

test('an admin signs in, opens settings, and the team list shows usernames', async ({ page }) => {
  await page.goto(base);
  await page.locator('input[autocomplete="username"]').fill('e2eadmin');
  await page.locator('input[type="password"]').fill('admin-pass-12');
  await page.getByRole('button', { name: /登录|Sign in/ }).click();
  await expect(page.getByRole('navigation')).toBeVisible({ timeout: 20_000 });

  await page.goto(`${base}/settings`);
  await expect(page.getByText(/团队成员|Team members/)).toBeVisible();
  await expect(page.getByText('@e2eviewer')).toBeVisible();

  // Signing out returns to the login card.
  await page.evaluate(async (origin) => {
    await fetch(`${origin}/api/auth/logout`, {
      method: 'POST',
      headers: { 'x-yfy-session': localStorage.getItem('yfy.session') ?? '' },
    });
    localStorage.removeItem('yfy.session');
  }, base);
  await page.goto(base);
  await expect(page.getByText(/登录易付云工作台|Sign in to Yifun Workspace/)).toBeVisible();
});