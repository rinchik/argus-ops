// Regression for Stop escaping a rejected send: delay the first
// task POST, press Stop during the submit-ack window, then have
// the server reject (400). A distinct second send must complete
// with ZERO cancel requests — a stale abort intent from the
// rejected send must not cancel the next task.
// Run containerized (Playwright 1.52.0 image) against the
// deployed app. Redacted output: counts and booleans only.
import { chromium } from 'playwright-core';

const BASE = process.env.ARGUS_BROWSER_BASE ?? 'http://127.0.0.1:18090';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
};

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
let taskPosts = 0;
let cancelPosts = 0;
page.on('request', (req) => {
  if (req.method() === 'POST' && req.url().endsWith('/v1/tasks')) taskPosts += 1;
  if (req.method() === 'POST' && /\/v1\/tasks\/[^/]+\/cancel/.test(req.url())) cancelPosts += 1;
});
let firstPost = true;
await page.route('**/v1/tasks', async (route) => {
  if (route.request().method() === 'POST' && firstPost) {
    firstPost = false;
    await new Promise((r) => setTimeout(r, 2400));
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'synthetic_rejection', message: 'synthetic rejection for stop repro' },
      }),
    });
    return;
  }
  await route.continue();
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
await ta.fill('restore-me-draft');
await ta.press('Enter');
await page.getByRole('button', { name: 'Stop', exact: true }).first().waitFor({ timeout: 15_000 });
await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
const deadline = Date.now() + 15_000;
while (Date.now() < deadline && (await ta.inputValue()) !== 'restore-me-draft') {
  await page.waitForTimeout(200);
}
check('rejected send: draft restored', (await ta.inputValue()) === 'restore-me-draft');
check('rejected send: exactly one task POST', taskPosts === 1, `taskPosts=${taskPosts}`);
check(
  'rejected send: no cancel for unaccepted send',
  cancelPosts === 0,
  `cancelPosts=${cancelPosts}`,
);

const marker = `STOPREPRO-${Date.now()}-OK`;
await ta.click();
await ta.fill(`Reply with exactly: ${marker}`);
await ta.press('Enter');
const settleDeadline = Date.now() + 240_000;
let seen = false;
while (Date.now() < settleDeadline && !seen) {
  seen = await page.evaluate(
    (m) =>
      // eslint-disable-next-line no-undef -- runs in the browser page
      [...document.querySelectorAll('[data-message-role="assistant"]')].some((el) =>
        (el.textContent ?? '').includes(m),
      ),
    marker,
  );
  if (!seen) await page.waitForTimeout(250);
}
await page
  .getByRole('button', { name: 'Stop', exact: true })
  .first()
  .waitFor({ state: 'hidden', timeout: 240_000 })
  .catch(() => undefined);
check('second send: marker appears', seen);
check('second send: no stale cancel', cancelPosts === 0, `cancelPosts=${cancelPosts}`);
await browser.close();
console.log(failures === 0 ? 'STOP-REPRO PASS' : `STOP-REPRO FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
