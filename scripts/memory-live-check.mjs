import { chromium } from 'playwright-core';
const BASE = 'http://127.0.0.1:18090';
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 200)));
await page.goto(BASE, { waitUntil: 'load' });
await page.waitForSelector('.chat-input-textarea', { timeout: 20_000 });
const toggle = page.getByRole('button', { name: /show sidebar/i }).first();
if ((await toggle.count()) === 1) await toggle.click();
await page.getByRole('button', { name: 'New chat' }).first().click();
await page.waitForSelector('.chat-input-textarea', { timeout: 15_000 });
const catalog = await page.evaluate(async () =>
  (await fetch('/v1/native-resources/models')).json(),
);
const model = catalog.models.find((m) => m.id === catalog.defaultModel) ?? catalog.models[0];
await page
  .locator('button')
  .filter({ hasText: model.name ?? model.id })
  .first()
  .waitFor({ timeout: 30_000 });
const before = await page.evaluate(() =>
  // eslint-disable-next-line no-undef -- runs in the browser page
  [...document.querySelectorAll('[data-message-role="assistant"]')]
    .map((el) => el.textContent ?? '')
    .join('\n'),
);
const ta = page.locator('.chat-input-textarea');
await ta.click();
await ta.fill('Use memory_search to search my memory for "ZEPHYR-42" and report what you find.');
await ta.press('Enter');
const deadline = Date.now() + 15_000;
while (Date.now() < deadline && (await ta.inputValue()) !== '') await page.waitForTimeout(200);
if ((await ta.inputValue()) !== '') {
  await page.getByRole('button', { name: 'Send', exact: true }).first().click();
}
const settled = await page
  .getByRole('button', { name: 'Stop', exact: true })
  .first()
  .waitFor({ state: 'hidden', timeout: 300_000 })
  .then(() => true)
  .catch(() => false);
const after = await page.evaluate(() =>
  // eslint-disable-next-line no-undef -- runs in the browser page
  [...document.querySelectorAll('[data-message-role="assistant"]')]
    .map((el) => el.textContent ?? '')
    .join('\n'),
);
const delta = after.startsWith(before) ? after.slice(before.length) : after;
const found = delta.split('ZEPHYR-42').length - 1;
console.log('SETTLED:', settled);
console.log('ASSISTANT_DELTA_ZEPHYR42_COUNT:', found);
console.log('ASSISTANT_DELTA_LENGTH:', delta.length);
await browser.close();
process.exit(settled && found >= 1 && delta.length > 20 ? 0 : 1);
