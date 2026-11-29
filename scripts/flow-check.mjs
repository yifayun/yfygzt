import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:8787';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});

const step = (message) => console.log(`[step] ${message}`);

await page.goto(base, { waitUntil: 'networkidle' });
await page.waitForSelector('text=看板', { timeout: 15000 });
step('workspace loaded');

await page.getByRole('button', { name: '新建 · 新建任务' }).click();
await page.waitForSelector('text=新建任务', { timeout: 8000 });
await page.getByPlaceholder('一句话描述这个任务').fill('给博客加一个关于页面');
await page.getByPlaceholder('描述期望结果、现状、约束与验收方式…').fill(
  '新增 about.md 与导航入口，说明站点定位与作者信息。\n\n验收：\n- 首页出现「关于」入口\n- about 页面可读、移动端不溢出',
);
step('new task dialog filled');
await page.screenshot({ path: 'tmp/flow-1-new-task.png' });

await page.getByRole('button', { name: '保存并启动' }).click();
await page.waitForSelector('text=智能路由', { timeout: 10000 });
step('start dialog opened');
// Force the deterministic simulator so the flow test does not depend on a real CLI.
await page.locator('select').nth(2).selectOption({ label: '内置模拟器' });
step('runtime forced to simulator');
await page.screenshot({ path: 'tmp/flow-2-start.png' });

await page.getByRole('button', { name: '先规划' }).click();
await page.waitForURL(/\/t\/task_/, { timeout: 15000 });
step(`navigated to ${page.url()}`);

await page.waitForSelector('text=待确认计划', { timeout: 40000 });
step('reached confirm gate');
await page.screenshot({ path: 'tmp/flow-3-plan.png' });

await page.getByRole('button', { name: '确认计划' }).click();
await page.waitForSelector('text=待验收变更', { timeout: 40000 });
step('reached review gate');
await page.screenshot({ path: 'tmp/flow-4-review.png' });

await page.getByRole('button', { name: '完成并合并' }).click();
await page.waitForSelector('[role="dialog"]', { timeout: 8000 });
await page.screenshot({ path: 'tmp/flow-5-done-dialog.png' });
await page.locator('[role="dialog"]').getByRole('button', { name: '完成', exact: true }).click();

await page.waitForSelector('text=已完成', { timeout: 40000 });
step('task done');
await page.screenshot({ path: 'tmp/flow-6-done.png' });

if (errors.length) {
  console.log('--- errors ---');
  for (const error of errors.slice(0, 6)) console.log(error);
  process.exitCode = 1;
} else {
  console.log('flow ok, no page errors');
}
await browser.close();
