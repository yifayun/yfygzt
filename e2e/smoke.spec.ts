import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const STATIC_ROUTES = [
  '/',
  '/projects',
  '/team',
  '/machines',
  '/runtime',
  '/inbox',
  '/settings',
  '/guide',
  '/skills',
  '/knowledge',
  '/drive',
  '/runs',
  '/computer',
  '/schedules',
];

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

/** Loads the sample project and hides the first-run tour for a fresh data dir. */
async function seedWorkspace(request: APIRequestContext): Promise<void> {
  await request.post('/api/demo');
  await request.patch('/api/settings', { data: { tourCompleted: true } });
}

test('every route renders without console errors', async ({ page, request }) => {
  await seedWorkspace(request);

  const projects = (await (await request.get('/api/projects')).json()) as { id: string }[];
  const tasks = (await (await request.get('/api/tasks')).json()) as { id: string }[];
  const agents = (await (await request.get('/api/agents')).json()) as { id: string }[];

  const routes = [
    ...STATIC_ROUTES,
    ...(projects[0] ? [`/p/${projects[0].id}`] : []),
    ...(tasks[0] ? [`/t/${tasks[0].id}`] : []),
    ...(agents[0] ? [`/agents/${agents[0].id}`] : []),
  ];

  for (const route of routes) {
    const errors = collectErrors(page);
    await page.goto(route);
    await expect(page.locator('body')).not.toBeEmpty();
    await expect(page.locator('#root')).not.toBeEmpty();
    await page.waitForTimeout(150);
    expect(errors, `console errors on ${route}`).toEqual([]);
  }
});

test('schedules page creates, runs and deletes a schedule', async ({ page, request }) => {
  const title = `e2e schedule ${Date.now()}`;
  // A fresh data directory only has a seeded team, so load the sample project
  // before touching the page (the "new schedule" button needs a project).
  await seedWorkspace(request);
  await page.goto('/schedules');
  await expect(page.locator('header')).toContainText(/日程|Schedules/);

  await page.getByRole('button', { name: /新建日程|New schedule/ }).click();
  await page.getByPlaceholder(/例如：每天早上检查依赖更新|e.g. Check dependency updates/).fill(title);
  await page.getByPlaceholder(/写清楚要做什么|Describe what to do/).fill('e2e spec body');
  await page.getByRole('button', { name: /^保存$|^Save$/ }).click();

  const card = page.locator('div.rounded-xl', { hasText: title }).first();
  await expect(card).toBeVisible();

  // Pause / resume through the switch in the card header.
  await card.getByRole('switch').click();
  await expect(card.getByText(/已暂停|Paused/)).toBeVisible();
  await card.getByRole('switch').click();
  await expect(card.getByText(/启用中|Active/)).toBeVisible();

  // "Run now" creates a task and opens it.
  await card.getByRole('button', { name: /立即运行|Run now/ }).click();
  await page.waitForURL(/\/t\/task_/, { timeout: 20_000 });
  const taskId = page.url().split('/t/')[1] ?? '';
  expect(taskId).toMatch(/^task_/);
  await expect(page.locator('body')).toBeVisible();
  await expect(page.getByText(title).first()).toBeVisible();

  // The card links back to the run it just started.
  await page.goto('/schedules');
  const again = page.locator('div.rounded-xl', { hasText: title }).first();
  await expect(again).toBeVisible();
  await again.getByTestId('schedule-last-run').click();
  await page.waitForURL(new RegExp(`/t/${taskId}`));

  // Clean up through the UI list.
  await page.goto('/schedules');
  const last = page.locator('div.rounded-xl', { hasText: title }).first();
  await expect(last).toBeVisible();
  await last.locator('button').last().click();
  await expect(page.locator('div.rounded-xl', { hasText: title })).toHaveCount(0);
});

test('task page opens the checkpoint dialog', async ({ page, request }) => {
  await seedWorkspace(request);
  const tasks = (await (await request.get('/api/tasks')).json()) as { id: string }[];
  expect(tasks[0]?.id).toBeTruthy();

  await page.goto(`/t/${tasks[0]!.id}`);
  await expect(page.locator('#root')).not.toBeEmpty();

  await page.getByRole('button', { name: /更多|More/ }).click();
  await page.getByRole('menuitem', { name: /检查点|Checkpoints/ }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(/检查点|Checkpoints/);
  // Either the list is empty or the API explains that no worktree exists yet.
  await expect(dialog.getByRole('button', { name: /创建检查点|Create checkpoint/ })).toBeVisible();
});

/**
 * Writes a two-file Markdown folder so the import scan has something to find.
 * Skill names carry a run-specific suffix because `reuseExistingServer` keeps
 * the e2e data directory between runs, and a second run that re-imported the
 * same names would find both already present and have nothing to commit.
 */
function writeSkillFolder(tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'yfy-e2e-skills-'));
  writeFileSync(
    join(dir, 'alpha.md'),
    `---\nname: e2e alpha ${tag}\ndescription: first imported skill\n---\n\nAlpha body text.\n`,
    'utf8',
  );
  mkdirSync(join(dir, 'nested'));
  writeFileSync(join(dir, 'nested', 'beta.md'), `---\nname: e2e beta ${tag}\n---\n\nBeta body text.\n`, 'utf8');
  writeFileSync(join(dir, 'ignore.txt.md.bak'), 'not markdown', 'utf8');
  return dir;
}

test('skills page imports Markdown files from a folder', async ({ page, request }) => {
  await seedWorkspace(request);
  const tag = String(Date.now());
  const dir = writeSkillFolder(tag);

  await page.goto('/skills');
  await expect(page.locator('header')).toContainText(/技能|Skills/);

  await page.getByRole('button', { name: /从目录导入|Import from folder/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  await dialog.getByPlaceholder(/path.*skills|技能/).fill(dir);
  await dialog.getByRole('button', { name: /^扫描$|^Scan$/ }).click();

  await expect(dialog.getByText(/找到 2 个 Markdown 文件|Found 2 Markdown files/)).toBeVisible();
  await expect(dialog.getByText(`e2e alpha ${tag}`)).toBeVisible();
  await expect(dialog.getByText(`e2e beta ${tag}`)).toBeVisible();

  await dialog.getByRole('button', { name: /导入 2 个|Import 2/ }).click();

  // The dialog closes and both skills show up in the list.
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`e2e alpha ${tag}`)).toBeVisible();
  await expect(page.getByText(`e2e beta ${tag}`)).toBeVisible();

  const skills = (await (await request.get('/api/skills')).json()) as { skills: { name: string; source?: string }[] };
  const imported = skills.skills.filter((skill) => skill.name.endsWith(` ${tag}`));
  expect(imported.map((skill) => skill.name).sort()).toEqual([`e2e alpha ${tag}`, `e2e beta ${tag}`]);

  // A second scan reports both as already present, so nothing is pending.
  await page.getByRole('button', { name: /从目录导入|Import from folder/ }).click();
  await dialog.getByPlaceholder(/path.*skills|技能/).fill(dir);
  await dialog.getByRole('button', { name: /^扫描$|^Scan$/ }).click();
  await expect(dialog.getByText(/已存在|Exists/).first()).toBeVisible();
  await expect(dialog.getByRole('button', { name: /导入 0|Import 0/ })).toBeDisabled();
});
