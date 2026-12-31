import { chromium } from 'playwright-core';
const BASE = 'http://127.0.0.1:18090';
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
page.on('console', (m) => console.log('CONSOLE', m.type(), m.text().slice(0, 300)));
page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 300)));
page.on('request', (r) => {
  if (r.url().includes('/v1/')) {
    console.log('REQ', r.method(), r.url().replace(BASE, ''), (r.postData() ?? '').slice(0, 160));
  }
});
page.on('response', async (res) => {
  if (res.url().includes('/v1/')) {
    console.log(
      'RES',
      res.status(),
      res.url().replace(BASE, ''),
      (await res.text().catch(() => '')).slice(0, 160),
    );
  }
});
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
const ta = page.locator('.chat-input-textarea');
await ta.click();
await ta.fill('Write a long essay of at least 400 words about the history of local computing.');
await ta.press('Enter');
const deadline = Date.now() + 15_000;
while (Date.now() < deadline && (await ta.inputValue()) !== '') await page.waitForTimeout(200);
await page.getByRole('button', { name: 'Stop', exact: true }).first().waitFor({ timeout: 60_000 });
// Wait for first streamed assistant text: a real running state,
// past the submit-ack window.
await page.locator('[data-message-role="assistant"]').first().waitFor({ timeout: 120_000 });
console.log('First assistant text at', new Date().toISOString());
console.log('Stop visible at', new Date().toISOString());
await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
console.log('Stop clicked at', new Date().toISOString());
const settled = await page
  .getByRole('button', { name: 'Stop', exact: true })
  .first()
  .waitFor({ state: 'hidden', timeout: 90_000 })
  .then(() => true)
  .catch(() => false);
console.log('SETTLED:', settled, 'at', new Date().toISOString());
const rootText = (await page.locator('#root').innerText()).slice(0, 500);
console.log('ROOT:', rootText.replace(/\n/g, ' | '));
await browser.close();
process.exit(settled ? 0 : 1);
