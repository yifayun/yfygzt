import { chromium } from 'playwright';

const url = process.argv[2] ?? 'http://127.0.0.1:8787/';
const shot = process.argv[3] ?? 'tmp/page.png';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}\n${error.stack ?? ''}`));
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
await page.screenshot({ path: shot });
console.log(`title=${await page.title()}`);
console.log(`url=${page.url()}`);
console.log(`text=${(await page.locator('body').innerText()).slice(0, 300).replace(/\s+/g, ' ')}`);
if (errors.length) {
  console.log('--- errors ---');
  for (const error of errors.slice(0, 8)) console.log(error);
  process.exitCode = 1;
} else {
  console.log('no page errors');
}
await browser.close();
