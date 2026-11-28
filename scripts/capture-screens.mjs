import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:8787';
const outDir = 'docs/screenshots';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });

async function reset(theme) {
  await page.request.patch(`${base}/api/settings`, { data: { theme } });
}

async function capture(path, file, options = {}) {
  await page.goto(base + path, { waitUntil: 'networkidle' });
  await page.waitForTimeout(options.wait ?? 1200);
  await page.screenshot({ path: `${outDir}/${file}.png` });
  console.log(`captured ${file}`);
}

await reset('dark');
const tasks = await (await page.request.get(`${base}/api/tasks`)).json();
const review = tasks.find((task) => task.phase === 'review');
const confirm = tasks.find((task) => task.phase === 'confirm');
const todo = tasks.find((task) => task.phase === 'todo');

await capture('/', 'workspace-dark');
await page.getByRole('button', { name: '浅色' }).click();
await page.waitForTimeout(700);
await page.screenshot({ path: `${outDir}/workspace-light.png` });
console.log('captured workspace-light');

await reset('dark');
if (review) await capture(`/t/${review.id}`, 'task-changes');
if (confirm) await capture(`/t/${confirm.id}`, 'task-plan');
if (todo) {
  await page.goto(`${base}/t/${todo.id}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '启动', exact: true }).first().click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${outDir}/start-task.png` });
  console.log('captured start-task');
}

await capture('/machines', 'machines');
await capture('/team', 'team');
await capture('/settings', 'settings');

await browser.close();
