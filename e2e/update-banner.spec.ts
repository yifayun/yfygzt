import { expect, test, type Page } from '@playwright/test';

/**
 * The update banner and settings card, driven by a mocked desktop bridge.
 *
 * A real `window.yfy` only exists inside the Electron shell, and the browser
 * never sees a genuine `latest.yml` release feed, so both are substituted: the
 * mock returns an "available" snapshot and exposes `__yfyUpdate.push` so a test
 * can walk the state machine (downloading → downloaded) the way the main
 * process would.
 */
const AVAILABLE = {
  phase: 'available',
  currentVersion: '0.10.18',
  latestVersion: '0.10.19',
  progress: 0,
  notes: '- 新增应用自动更新',
  error: null,
  checkedAt: '2026-12-14T10:00:00.000Z',
  skippedVersion: null,
};

async function mockDesktop(page: Page, initial: unknown = AVAILABLE): Promise<void> {
  await page.addInitScript((seed) => {
    const listeners: ((next: unknown) => void)[] = [];
    let current = seed;
    const win = window as unknown as { yfy: unknown; __yfyUpdate: unknown };
    win.__yfyUpdate = {
      get state() {
        return current;
      },
      push(next: unknown) {
        current = next;
        for (const listener of listeners) listener(next);
      },
    };
    win.yfy = {
      isDesktop: true,
      updateState: async () => current,
      onUpdateState: (listener: (next: unknown) => void) => listeners.push(listener),
      updateCheck: async () => current,
      updateDownload: async () => {
        current = { ...(current as Record<string, unknown>), phase: 'downloading', progress: 42 };
        for (const listener of listeners) listener(current);
        return current;
      },
      updateSkip: async () => {
        current = { ...(current as Record<string, unknown>), phase: 'idle' };
        for (const listener of listeners) listener(current);
        return current;
      },
      updateInstall: async () => true,
    };
  }, initial);
}

async function pushState(page: Page, patch: Record<string, unknown>): Promise<void> {
  await page.evaluate((next) => {
    const hook = (window as unknown as { __yfyUpdate: { state: Record<string, unknown>; push(s: unknown): void } }).__yfyUpdate;
    hook.push({ ...hook.state, ...next });
  }, patch);
}

test('the banner offers a background download and then a restart', async ({ page, request }) => {
  await request.patch('/api/settings', { data: { tourCompleted: true } });
  await mockDesktop(page);
  await page.goto('/');

  await expect(page.getByText(/发现新版本 v0\.10\.19/)).toBeVisible();
  await page.getByRole('button', { name: /下载更新/ }).click();
  await expect(page.getByText(/正在下载更新 · 42%/)).toBeVisible();

  await pushState(page, { phase: 'downloaded', progress: 100 });
  await expect(page.getByText(/新版本 v0\.10\.19 已下载/)).toBeVisible();
  await expect(page.getByRole('button', { name: /立即重启安装/ })).toBeVisible();
  // The download button must be gone: there is nothing left to fetch.
  await expect(page.getByRole('button', { name: /下载更新/ })).toHaveCount(0);
});

test('skipping a version hides the banner without repeating the prompt', async ({ page, request }) => {
  await request.patch('/api/settings', { data: { tourCompleted: true } });
  await mockDesktop(page);
  await page.goto('/');

  await expect(page.getByText(/发现新版本 v0\.10\.19/)).toBeVisible();
  await page.getByRole('button', { name: /忽略此版本/ }).click();
  await expect(page.getByText(/发现新版本 v0\.10\.19/)).toHaveCount(0);
});

test('a browser build renders no update UI at all', async ({ page, request }) => {
  await request.patch('/api/settings', { data: { tourCompleted: true } });
  await page.goto('/settings');
  await expect(page.getByText(/应用更新/)).toHaveCount(0);
  await expect(page.getByText(/发现新版本/)).toHaveCount(0);
});

test('the settings card mirrors the same state', async ({ page, request }) => {
  await request.patch('/api/settings', { data: { tourCompleted: true } });
  await mockDesktop(page);
  await page.goto('/settings');

  await expect(page.getByText(/应用更新/)).toBeVisible();
  // The banner is global, so the card copy is the second match on this page.
  await expect(page.getByText(/发现新版本 v0\.10\.19/).last()).toBeVisible();
  await expect(page.getByText(/上次检查/)).toBeVisible();
  await page.getByRole('button', { name: /下载更新/ }).last().click();
  await expect(page.getByText(/正在下载更新 · 42%/).last()).toBeVisible();
});
