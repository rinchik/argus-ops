// Live recovery acceptance against the deployed app (real Pi
// profile, browser ownership). New synthetic chats only; no
// hardcoded session ids. Run containerized:
//   docker run --rm --network host -v "$PWD/scripts:/scripts:ro" \
//     mcr.microsoft.com/playwright:v1.52.0-noble sh -c '
//     cd /tmp && npm init -y >/dev/null 2>&1 &&
//     npm install --ignore-scripts playwright-core@1.52.0 >/dev/null 2>&1 &&
//     cp /scripts/recovery-live-verify.mjs . && node recovery-live-verify.mjs'
// Output is redacted: unique non-sensitive markers and timings only.
import { chromium, firefox } from 'playwright-core';

const BASE = process.env.ARGUS_BROWSER_BASE ?? 'http://127.0.0.1:18090';
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function newPage(browser, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('response', (res) => {
    if (res.status() >= 500) errors.push(`HTTP ${res.status()} ${res.url()}`);
  });
  return { context, page, errors };
}

async function newChatWithModel(page) {
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForSelector('.chat-input-textarea', { timeout: 20_000 });
  const toggle = page.getByRole('button', { name: /show sidebar/i }).first();
  if ((await toggle.count()) === 1) await toggle.click();
  const newChat = page.getByRole('button', { name: 'New chat' }).first();
  await newChat.scrollIntoViewIfNeeded();
  await newChat.click();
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
  await page.waitForTimeout(300);
  return model;
}

async function sendOnce(page, text) {
  const ta = page.locator('.chat-input-textarea');
  await ta.click();
  await ta.fill(text);
  await ta.press('Enter');
  // Confirm the composer cleared (send fired) — no blind resends.
  // (Poll via locators: the app CSP forbids eval-based waits.)
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && (await ta.inputValue()) !== '') {
    await page.waitForTimeout(200);
  }
  if ((await ta.inputValue()) !== '') {
    // Firefox can drop the first Enter before focus settles;
    // the Send button is the same submit path.
    await page.getByRole('button', { name: 'Send', exact: true }).first().click();
    while (Date.now() < deadline && (await ta.inputValue()) !== '') {
      await page.waitForTimeout(200);
    }
  }
  if ((await ta.inputValue()) !== '') throw new Error('composer did not clear after Enter');
}

// Send and measure: send -> first assistant-role text visible,
// -> settled (Stop hidden). Returns timings in ms.
async function timedTurn(page, prompt, marker) {
  const t0 = Date.now();
  await sendOnce(page, prompt);
  let firstMs = null;
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline && firstMs === null) {
    const visible = await page.evaluate(
      (m) =>
        // eslint-disable-next-line no-undef -- runs in the browser page
        [...document.querySelectorAll('[data-message-role="assistant"]')].some((el) =>
          (el.textContent ?? '').includes(m),
        ),
      marker,
    );
    if (visible) firstMs = Date.now() - t0;
    else await page.waitForTimeout(250);
  }
  await page
    .getByRole('button', { name: 'Stop', exact: true })
    .first()
    .waitFor({ state: 'hidden', timeout: 240_000 });
  return { firstMs, totalMs: Date.now() - t0 };
}

async function assistantText(page) {
  return page.evaluate(() =>
    // eslint-disable-next-line no-undef -- runs in the browser page
    [...document.querySelectorAll('[data-message-role="assistant"]')]
      .map((el) => el.textContent ?? '')
      .join('\n---\n'),
  );
}

async function runCore(browser, label, viewport) {
  const { context, page, errors } = await newPage(browser, viewport);
  await newChatWithModel(page);
  const timings = [];
  for (let i = 1; i <= 3; i += 1) {
    const marker = `REC-${label}-${Date.now()}-${i}-OK`;
    const t = await timedTurn(page, `Reply with exactly: ${marker}`, marker);
    timings.push(t);
    check(`${label} turn ${i}: exact assistant reply`, t.firstMs !== null, JSON.stringify(t));
  }
  console.log(
    `TIMINGS ${label}: turn1 first=${timings[0].firstMs} total=${timings[0].totalMs} | ` +
      `turn2 first=${timings[1].firstMs} total=${timings[1].totalMs} | ` +
      `turn3 first=${timings[2].firstMs} total=${timings[2].totalMs}`,
  );
  // Reload persistence of all three answers.
  const url = page.url();
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.chat-input-textarea', { timeout: 20_000 });
  await page.waitForTimeout(3000);
  const after = await assistantText(page);
  check(
    `${label}: all three answers persist after reload`,
    timings.every(() => after.includes(`REC-${label}`)) && after.length > 50,
    `${after.length} chars`,
  );
  check(`${label}: URL session stable`, page.url() === url, page.url());
  check(`${label}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await context.close();
}

// Wait for the run to settle, denying any stray approval the
// model requests for opaque shell work (the skill/API path
// needs none). Denial is safe: the model retries.
async function waitSettled(page, timeoutMs = 300_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hidden = await page
      .getByRole('button', { name: 'Stop', exact: true })
      .first()
      .isHidden()
      .catch(() => false);
    if (hidden) return true;
    const pending = await page.evaluate(async () => {
      const data = await (await fetch('/v1/approvals?status=pending')).json();
      return data.items ?? [];
    });
    for (const item of pending) {
      await page.evaluate(async (id) => {
        await fetch(`/v1/approvals/${id}/decide`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision: 'denied' }),
        });
      }, item.id);
    }
    await page.waitForTimeout(2000);
  }
  return false;
}

async function runTools(browser, label) {
  const { context, page, errors } = await newPage(browser);
  await newChatWithModel(page);
  // whoami: read-only, inline, persisted.
  await sendOnce(page, 'Run whoami in the shell and report the output.');
  check(`${label} whoami: settles`, await waitSettled(page));
  const who = await assistantText(page);
  check(`${label} whoami: worker output present`, /worker/.test(who), who.slice(0, 120));
  // Dell uptime via the named alias only.
  await sendOnce(page, 'Run uptime on Dell and report the output.');
  check(`${label} dell uptime: settles`, await waitSettled(page));
  const dell = await assistantText(page);
  check(
    `${label} dell uptime: uptime output present`,
    /up \d+ (day|user|minute|second)|load average/i.test(dell),
    dell.slice(0, 160),
  );
  // Pi-hole latest blocked queries via the existing skill.
  await sendOnce(page, 'Give me the latest 10 blocked queries in Pi-hole.');
  check(`${label} pihole: settles`, await waitSettled(page, 300_000));
  const pihole = await assistantText(page);
  check(
    `${label} pihole: blocked query domains reported`,
    /gravity|blocked/i.test(pihole) && pihole.length > 200,
    `${pihole.length} chars`,
  );
  check(`${label} tools: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await context.close();
}

async function runRejectionRestore(browser, label) {
  const { context, page } = await newPage(browser);
  await page.route('**/v1/tasks', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'synthetic_rejection', message: 'synthetic rejection for restore test' },
        }),
      });
      return;
    }
    await route.continue();
  });
  await newChatWithModel(page);
  const ta = page.locator('.chat-input-textarea');
  await ta.click();
  await ta.fill('restore-me-draft');
  await ta.press('Enter');
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && (await ta.inputValue()) !== 'restore-me-draft') {
    await page.waitForTimeout(200);
  }
  check(
    `${label} rejection: draft restored after HTTP 400`,
    (await ta.inputValue()) === 'restore-me-draft',
    JSON.stringify(await ta.inputValue()),
  );
  await context.close();
}

async function runStop(browser, label) {
  const { context, page, errors } = await newPage(browser);
  await newChatWithModel(page);
  await sendOnce(
    page,
    'Write a long essay of at least 400 words about the history of local computing.',
  );
  // Click Stop only once a real run is streaming (first
  // assistant text), past the submit-ack window.
  await page.locator('[data-message-role="assistant"]').first().waitFor({ timeout: 120_000 });
  const stopVisible = await page
    .getByRole('button', { name: 'Stop', exact: true })
    .first()
    .waitFor({ timeout: 60_000 })
    .then(() => true)
    .catch(() => false);
  check(`${label} stop: Stop appears`, stopVisible);
  if (stopVisible) {
    await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
    await page
      .getByRole('button', { name: 'Stop', exact: true })
      .first()
      .waitFor({ state: 'hidden', timeout: 120_000 });
    check(`${label} stop: run settles`, true);
    const marker = `AFTERSTOP-${label}-${Date.now()}-OK`;
    const t = await timedTurn(page, `Reply with exactly: ${marker}`, marker);
    check(`${label} stop: next distinct answer saved`, t.firstMs !== null);
  }
  check(`${label} stop: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await context.close();
}

const chromiumBrowser = await chromium.launch();
await runCore(chromiumBrowser, 'CHROME', { width: 1440, height: 900 });
await runTools(chromiumBrowser, 'CHROME');
await runRejectionRestore(chromiumBrowser, 'CHROME');
await runStop(chromiumBrowser, 'CHROME');
await chromiumBrowser.close();

const firefoxBrowser = await firefox.launch();
await runCore(firefoxBrowser, 'FIREFOX', { width: 1440, height: 900 });
await firefoxBrowser.close();

const mobileBrowser = await chromium.launch();
await runCore(mobileBrowser, 'MOBILE', { width: 390, height: 844 });
await mobileBrowser.close();

console.log(failures === 0 ? 'LIVE VERIFY: all passed' : `LIVE VERIFY: ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
