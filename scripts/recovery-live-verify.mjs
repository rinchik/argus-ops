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

function stripUrl(url) {
  // Redacted evidence only: never log query strings (session refs).
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return 'redacted-url';
  }
}

async function newPage(browser, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 200));
  });
  page.on('pageerror', (err) => errors.push(String(err).slice(0, 200)));
  page.on('response', (res) => {
    if (res.status() >= 500) errors.push(`HTTP ${res.status()} ${stripUrl(res.url())}`);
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
  // Phone-width Enter inserts a newline; the Send button is the
  // submit path there. Desktop uses Enter, with the Send button
  // only as a fallback if Enter was dropped before focus settled.
  const width = page.viewportSize()?.width ?? 1440;
  const useButtonFirst = width <= 600;
  const deadline = Date.now() + 15_000;
  const waitCleared = async () => {
    while (Date.now() < deadline && (await ta.inputValue()) !== '') {
      await page.waitForTimeout(200);
    }
  };
  if (useButtonFirst) {
    await page.getByRole('button', { name: 'Send', exact: true }).first().click();
    await waitCleared();
  } else {
    await ta.press('Enter');
    await waitCleared();
    if ((await ta.inputValue()) !== '') {
      await page.getByRole('button', { name: 'Send', exact: true }).first().click();
      await waitCleared();
    }
  }
  if ((await ta.inputValue()) !== '') throw new Error('composer did not clear after send');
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

// Persisted-result check: count history entries whose assistant
// text block is exactly the marker. Thinking blocks (which may
// legitimately mention the marker) and DOM duplication do not
// count. Returns counts per marker, or null on fetch failure.
async function historyExactTextCounts(page, markers) {
  const ref = new URL(page.url()).searchParams.get('session');
  if (!ref) return null;
  return page.evaluate(
    async ({ ref, markers }) => {
      const res = await fetch(`/v1/native-sessions/${encodeURIComponent(ref)}/history?limit=200`);
      if (!res.ok) return null;
      const data = await res.json();
      const counts = {};
      for (const marker of markers) {
        counts[marker] = (data.entries ?? []).filter(
          (e) =>
            e.role === 'assistant' &&
            Array.isArray(e.content) &&
            e.content.some(
              (b) => b.type === 'text' && typeof b.text === 'string' && b.text.trim() === marker,
            ),
        ).length;
      }
      return counts;
    },
    { ref, markers },
  );
}

async function runCore(browser, label, viewport) {
  const { context, page, errors } = await newPage(browser, viewport);
  await newChatWithModel(page);
  const timings = [];
  const markers = [];
  for (let i = 1; i <= 3; i += 1) {
    const marker = `REC-${label}-${Date.now()}-${i}-OK`;
    markers.push(marker);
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
  // Reload persistence: each marker is exactly one persisted
  // assistant text entry (thinking mentions do not count).
  const counts = await historyExactTextCounts(page, markers);
  check(
    `${label}: each answer persisted exactly once after reload`,
    counts !== null && markers.every((m) => counts[m] === 1),
    counts ? `counts=${markers.map((m) => counts[m]).join(',')}` : 'history fetch failed',
  );
  check(`${label}: URL session stable`, page.url() === url);
  check(`${label}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await context.close();
}

// Wait for the run to settle WITHOUT deciding any approval.
// The verifier never approves or denies: a pending approval is
// a signal the supported path needed one, which is reported
// (read-only count only) instead of being papered over.
async function waitSettled(page, timeoutMs = 300_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hidden = await page
      .getByRole('button', { name: 'Stop', exact: true })
      .first()
      .isHidden()
      .catch(() => false);
    if (hidden) return true;
    await page.waitForTimeout(2000);
  }
  let pendingCount = -1;
  try {
    const data = await page.evaluate(async () =>
      (await fetch('/v1/approvals?status=pending')).json(),
    );
    pendingCount = Array.isArray(data.items) ? data.items.length : -1;
  } catch {
    pendingCount = -1;
  }
  console.log(`INFO waitSettled timed out; pending approvals (read-only count)=${pendingCount}`);
  return false;
}

// Assistant text added since a previous snapshot, so earlier
// answers or errors can never satisfy a later tool check.
function deltaSince(before, after) {
  return after.startsWith(before) ? after.slice(before.length) : after;
}

async function runTools(browser, label) {
  const { context, page, errors } = await newPage(browser);
  await newChatWithModel(page);
  // whoami: read-only, inline, persisted.
  let before = await assistantText(page);
  await sendOnce(page, 'Run whoami in the shell and report the output.');
  check(`${label} whoami: settles`, await waitSettled(page));
  let delta = deltaSince(before, await assistantText(page));
  check(
    `${label} whoami: worker output present`,
    /worker/.test(delta),
    `delta=${delta.length} chars`,
  );
  // Dell uptime via the named alias only.
  before = await assistantText(page);
  await sendOnce(page, 'Run uptime on Dell and report the output.');
  check(`${label} dell uptime: settles`, await waitSettled(page));
  delta = deltaSince(before, await assistantText(page));
  check(
    `${label} dell uptime: uptime output present`,
    /up \d+ (day|user|minute|second)|load average/i.test(delta),
    `delta=${delta.length} chars`,
  );
  // Pi-hole latest blocked queries via the existing skill.
  before = await assistantText(page);
  await sendOnce(page, 'Use the Pi-hole skill to give me the latest 10 blocked queries.');
  check(`${label} pihole: settles`, await waitSettled(page, 300_000));
  delta = deltaSince(before, await assistantText(page));
  check(
    `${label} pihole: blocked query domains reported`,
    /gravity|blocked/i.test(delta) && delta.length > 200,
    `delta=${delta.length} chars`,
  );
  check(`${label} tools: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await context.close();
}

async function runRejectionRestore(browser, label) {
  const { context, page } = await newPage(browser);
  let taskPosts = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/v1/tasks')) taskPosts += 1;
  });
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
  check(`${label} rejection: task POST was observed`, taskPosts >= 1, `taskPosts=${taskPosts}`);
  check(
    `${label} rejection: draft restored after HTTP 400`,
    (await ta.inputValue()) === 'restore-me-draft',
    `valueLen=${(await ta.inputValue()).length}`,
  );
  await context.close();
}

async function runStop(browser, label) {
  const { context, page, errors } = await newPage(browser);
  let cancelPosts = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/v1\/tasks\/[^/]+\/cancel/.test(req.url())) cancelPosts += 1;
  });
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
    check(`${label} stop: cancel POST observed`, cancelPosts >= 1, `cancelPosts=${cancelPosts}`);
    const marker = `AFTERSTOP-${label}-${Date.now()}-OK`;
    const t = await timedTurn(page, `Reply with exactly: ${marker}`, marker);
    const counts = await historyExactTextCounts(page, [marker]);
    check(
      `${label} stop: next distinct answer persisted once`,
      t.firstMs !== null && counts !== null && counts[marker] === 1,
      counts ? `count=${counts[marker]}` : 'history fetch failed',
    );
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
