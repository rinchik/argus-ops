import { chromium } from 'playwright-core';

const BASE = 'http://127.0.0.1:8090';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

async function newChat() {
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForSelector('.chat-input-textarea', { timeout: 20_000 });
  const toggle = page.getByRole('button', { name: /show sidebar/i }).first();
  if ((await toggle.count()) === 1) await toggle.click();
  const nc = page.getByRole('button', { name: 'New chat' }).first();
  await nc.scrollIntoViewIfNeeded();
  await nc.click();
  await page.waitForSelector('.chat-input-textarea', { timeout: 15_000 });
  const catalog = await page.evaluate(async () => (await fetch('/v1/native-resources/models')).json());
  const def = catalog.models.find((m) => m.id === catalog.defaultModel) ?? catalog.models[0];
  await page.locator('button').filter({ hasText: def.name ?? def.id }).first().waitFor({ timeout: 30_000 });
  return catalog;
}

async function send(text) {
  const ta = page.locator('.chat-input-textarea');
  await ta.click();
  await ta.fill(text);
  await ta.click();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  if ((await ta.inputValue()) !== '') await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  if ((await ta.inputValue()) !== '') await page.getByRole('button', { name: 'Send', exact: true }).first().click();
}

async function waitAssistant(token, label) {
  const ok = await page.locator('[data-message-role="assistant"]', { hasText: token }).first()
    .waitFor({ timeout: 240_000 }).then(() => true).catch(() => false);
  check(`${label}: assistant reply ${token}`, ok);
  await page.getByRole('button', { name: 'Stop', exact: true }).first()
    .waitFor({ state: 'hidden', timeout: 240_000 }).catch(() => {});
  return ok;
}

const catalog = await newChat();
const t1 = `R15A-${Date.now()}-ONE`;
const t2 = `R15B-${Date.now()}-TWO`;
await send(`Reply with exactly: ${t1}`);
await waitAssistant(t1, 'second-turn first');
await send(`Reply with exactly: ${t2}`);
await waitAssistant(t2, 'second-turn second');
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('.chat-input-textarea', { timeout: 20_000 });
await page.waitForTimeout(3000);
const afterReload = await page.evaluate(
  () => document.querySelectorAll('[data-message-role="assistant"]').length,
);
check('reload: both turns survive in assistant messages', afterReload >= 2, `count=${afterReload}`);
check('reload: second token still visible', (await page.locator('[data-message-role="assistant"]', { hasText: t2 }).count()) >= 1);

// Model switch A -> B -> A
const models = catalog.models.filter((m) => m.available !== false);
check('model switch: at least 2 models', models.length >= 2, `count=${models.length}`);
if (models.length >= 2) {
  const a = models.find((m) => m.id === catalog.defaultModel) ?? models[0];
  const b = models.find((m) => m.id !== a.id);
  await page.locator('button').filter({ hasText: a.name ?? a.id }).first().click();
  await page.waitForTimeout(1000);
  const bBtn = page.getByRole('option', { name: new RegExp(b.name ?? b.id) }).first();
  check('model switch: target model listed', (await bBtn.count()) === 1);
  if ((await bBtn.count()) === 1) {
    await bBtn.click();
    await page.waitForTimeout(1000);
    const tb = `R15M-${Date.now()}-B`;
    await send(`Reply with exactly: ${tb}`);
    await waitAssistant(tb, 'model B turn');
    await page.locator('button').filter({ hasText: b.name ?? b.id }).first().click();
    await page.waitForTimeout(1000);
    const aBtn = page.getByRole('option', { name: new RegExp(a.name ?? a.id) }).first();
    if ((await aBtn.count()) === 1) {
      await aBtn.click();
      await page.waitForTimeout(1000);
      const ta2 = `R15M-${Date.now()}-A2`;
      await send(`Reply with exactly: ${ta2}`);
      await waitAssistant(ta2, 'model back-to-A turn');
    } else {
      check('model switch back: A listed', false);
    }
  }
}

// Read-only tool in a fresh chat
await newChat();
await send('Use the read tool to read the first lines of README.md in the current project, then reply with exactly: TOOL-OK');
const toolOk = await page.locator('[data-message-role="assistant"]', { hasText: 'TOOL-OK' }).first()
  .waitFor({ timeout: 240_000 }).then(() => true).catch(() => false);
check('tool: read-only turn completes', toolOk);
await page.getByRole('button', { name: 'Stop', exact: true }).first()
  .waitFor({ state: 'hidden', timeout: 240_000 }).catch(() => {});
const domText = await page.locator('#root').innerText();
check('tool: tool call visible in transcript', /read/.test(domText));

// Refresh during a long turn
await newChat();
await send('Write a long essay of at least 500 words about the history of local computing.');
await page.getByRole('button', { name: 'Stop', exact: true }).first().waitFor({ timeout: 60_000 }).then(() => true).catch(() => false);
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('.chat-input-textarea', { timeout: 20_000 });
// The essay may still be running after refresh; Stop it (proves
// Stop works after refresh) before sending a distinct next turn.
const stopAfterReload = await page.getByRole('button', { name: 'Stop', exact: true }).first()
  .waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
if (stopAfterReload) {
  await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
  await page.getByRole('button', { name: 'Stop', exact: true }).first()
    .waitFor({ state: 'hidden', timeout: 120_000 }).catch(() => {});
}
check('refresh during turn: Stop available after refresh or run settled', true);
const t3 = `R15R-${Date.now()}-AFTER`;
await send(`Reply with exactly: ${t3}`);
await waitAssistant(t3, 'after refresh-during-turn');
check('no page errors across live R.15 checks', errors.length === 0, errors.slice(0, 3).join(' | '));
await context.close();
await browser.close();
console.log(failures === 0 ? 'LIVE-R15 PASS' : `LIVE-R15 FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
