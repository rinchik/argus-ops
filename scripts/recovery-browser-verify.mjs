// R.10 acceptance: rendered-browser checks against the deployed
// app (real Pi profile) in Chromium and Firefox. Run containerized:
//   docker run --rm --network host -v "$PWD/scripts:/scripts:ro" \
//     mcr.microsoft.com/playwright:v1.52.0-noble sh -c '
//     cd /tmp && npm init -y >/dev/null 2>&1 &&
//     npm install --ignore-scripts playwright-core@1.52.0 >/dev/null 2>&1 &&
//     cp /scripts/recovery-browser-verify.mjs . && node recovery-browser-verify.mjs'
// Redacted output: tokens are unique non-sensitive markers only.
import { chromium, firefox } from 'playwright-core';

const BASE = process.env.ARGUS_BROWSER_BASE ?? 'http://127.0.0.1:18090';
// No default session id: the crashing-session block runs only
// when the operator supplies a synthetic/specific ref via env.
const CRASHING = process.env.ARGUS_CRASHING_SESSION || null;
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function stripUrl(url) {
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
  page.on('requestfailed', (req) => {
    if (req.url().includes('/v1/') && !/ABORT/i.test(req.failure()?.errorText ?? ''))
      errors.push(`requestfailed ${stripUrl(req.url())}`);
  });
  return { context, page, errors };
}

async function loadCrashing(page) {
  await page.goto(`${BASE}/?session=${encodeURIComponent(CRASHING)}`, { waitUntil: 'load' });
  await page.waitForSelector('#root', { timeout: 15_000 });
  await page.waitForSelector('.chat-input-textarea', { timeout: 20_000 });
  await page.waitForTimeout(2000);
  const text = await page.locator('#root').innerText();
  check('crashing session: shell renders with history', text.length > 1000, `${text.length} chars`);
  check(
    'crashing session: composer present',
    (await page.locator('.chat-input-textarea').count()) === 1,
  );
  const fileUrls = await page.evaluate(
    // eslint-disable-next-line no-undef -- runs in the browser page
    () => document.querySelectorAll('a[href^="file:"], img[src^="file:"], a[href^="FILE:"]').length,
  );
  check('crashing session: no raw file: URLs in DOM', fileUrls === 0, `got ${fileUrls}`);
  return text;
}

async function newChatWithModel(page) {
  const newChat = page.getByRole('button', { name: 'New chat' }).first();
  const toggle = page.getByRole('button', { name: /show sidebar/i }).first();
  if ((await toggle.count()) === 1) await toggle.click();
  await newChat.scrollIntoViewIfNeeded();
  await newChat.click();
  await page.waitForSelector('.chat-input-textarea', { timeout: 15_000 });
  const catalog = await page.evaluate(async () =>
    (await fetch('/v1/native-resources/models')).json(),
  );
  const model = catalog.models.find((m) => m.id === catalog.defaultModel) ?? catalog.models[0];
  // Wait until the composer shows a selected model; sending before
  // the default loads is rejected with "Choose a model".
  await page
    .locator('button')
    .filter({ hasText: model.name ?? model.id })
    .first()
    .waitFor({ timeout: 30_000 });
  await page.waitForTimeout(500);
}

async function sendPrompt(page, text) {
  const ta = page.locator('.chat-input-textarea');
  await ta.click();
  await ta.fill(text);
  // Phone-width Enter inserts a newline; Send is the submit path.
  if ((page.viewportSize()?.width ?? 1440) <= 600) {
    await page.getByRole('button', { name: 'Send', exact: true }).first().click();
    return;
  }
  await ta.click();
  await page.keyboard.press('Enter');
  // Firefox can drop the first Enter before focus settles; retry once.
  await page.waitForTimeout(1000);
  if ((await ta.inputValue()) !== '') await page.keyboard.press('Enter');
  await page.waitForTimeout(1000);
  if ((await ta.inputValue()) !== '') {
    await page.getByRole('button', { name: 'Send', exact: true }).first().click();
  }
}

async function assistantCount(page, needle) {
  return page.evaluate(
    (n) =>
      // eslint-disable-next-line no-undef -- runs in the browser page
      [...document.querySelectorAll('[data-message-role="assistant"]')].filter((el) =>
        (el.textContent ?? '').includes(n),
      ).length,
    needle,
  );
}

async function chatTurn(page, token) {
  await sendPrompt(page, `Reply with exactly: ${token}`);
  // Assistant-role only: a token echoed in the user prompt must
  // never count as a reply.
  await page
    .locator('[data-message-role="assistant"]', { hasText: token })
    .first()
    .waitFor({ timeout: 240_000 });
  await page
    .getByRole('button', { name: 'Stop', exact: true })
    .first()
    .waitFor({ state: 'hidden', timeout: 240_000 });
  check(
    'chatTurn: token appears exactly once in assistant role',
    (await assistantCount(page, token)) === 1,
  );
}

// Negative control for the thinking visibility fix: with no stored
// preference, any supplied thinking block must be expanded after
// settlement. Returns the number of thinking blocks observed.
async function checkThinkingVisible(page, label) {
  const state = await page.evaluate(() => {
    // eslint-disable-next-line no-undef -- runs in the browser page
    const blocks = [...document.querySelectorAll('[data-thinking-block]')];
    return blocks.map((el) => ({
      expanded: el.getAttribute('data-expanded'),
      textLength: (el.textContent ?? '').length,
    }));
  });
  if (state.length === 0) {
    console.log(`INFO ${label}: no thinking block supplied by model (untested, not a pass)`);
    return 0;
  }
  check(
    `${label}: supplied thinking is expanded after settlement`,
    state.every((b) => b.expanded === 'true'),
    JSON.stringify(state),
  );
  return state.length;
}

const chromiumBrowser = await chromium.launch();
{
  const { context, page, errors } = await newPage(chromiumBrowser);
  if (!CRASHING) {
    console.log('SKIP chromium crashing/bare-URL blocks: ARGUS_CRASHING_SESSION not set');
  } else {
    await loadCrashing(page);
    check(
      'chromium crashing: no page errors on first load',
      errors.length === 0,
      errors.slice(0, 2).join(' | '),
    );
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#root', { timeout: 15_000 });
    await page.waitForTimeout(4000);
    check(
      'chromium crashing: history survives reload',
      (await page.locator('#root').innerText()).length > 1000,
    );
    check(
      'chromium crashing: no page errors after reload',
      errors.length === 0,
      errors.slice(0, 2).join(' | '),
    );

    // Bare URL restores the same session from tab memory.
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForTimeout(4000);
    check(
      'chromium bare URL: restores remembered session',
      (await page.locator('#root').innerText()).length > 1000 &&
        new URL(page.url()).searchParams.get('session') === CRASHING,
    );
    check('chromium bare URL: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  }

  // Fresh chat: exact reply, Stop visibility, second turn.
  await newChatWithModel(page);
  const token = `R10-${Date.now()}-OK`;
  await sendPrompt(page, `Reply with exactly: ${token}`);
  const stopSeen = await page
    .getByRole('button', { name: 'Stop', exact: true })
    .first()
    .waitFor({ timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  check('chromium chat: Stop appears while running', stopSeen);
  await page
    .locator('[data-message-role="assistant"]', { hasText: token })
    .first()
    .waitFor({ timeout: 240_000 });
  await page
    .getByRole('button', { name: 'Stop', exact: true })
    .first()
    .waitFor({ state: 'hidden', timeout: 240_000 });
  check('chromium chat: first exact reply renders', true);
  await checkThinkingVisible(page, 'chromium chat');

  // Stop a long generation promptly; the UI must settle and stay usable.
  await sendPrompt(
    page,
    'Write a long essay of at least 400 words about the history of local computing.',
  );
  const stopVisible = await page
    .getByRole('button', { name: 'Stop', exact: true })
    .first()
    .waitFor({ timeout: 60_000 })
    .then(() => true)
    .catch(() => false);
  check('chromium stop: Stop becomes clickable during long generation', stopVisible);
  if (stopVisible) {
    await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
    await page
      .getByRole('button', { name: 'Stop', exact: true })
      .first()
      .waitFor({ state: 'hidden', timeout: 120_000 });
    check('chromium stop: run settles after Stop', true);
    check(
      'chromium stop: composer usable afterwards',
      await page.locator('.chat-input-textarea').isEnabled(),
    );
  }
  check(
    'chromium chat: no page errors across chat + stop',
    errors.length === 0,
    errors.slice(0, 2).join(' | '),
  );
  await context.close();
}

// Mobile-width critical chat case (same Chromium instance).
{
  const { context, page, errors } = await newPage(chromiumBrowser, { width: 390, height: 844 });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForSelector('.chat-input-textarea', { timeout: 20_000 });
  await newChatWithModel(page);
  await chatTurn(page, `R10MOB-${Date.now()}-OK`);
  check('chromium mobile: exact reply renders in assistant role', true);
  await checkThinkingVisible(page, 'chromium mobile');
  check('chromium mobile: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await context.close();
}
await chromiumBrowser.close();

const firefoxBrowser = await firefox.launch();
{
  const { context, page, errors } = await newPage(firefoxBrowser);
  if (!CRASHING) {
    console.log('SKIP firefox crashing blocks: ARGUS_CRASHING_SESSION not set');
  } else {
    await loadCrashing(page);
    check('firefox crashing: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#root', { timeout: 15_000 });
    await page.waitForTimeout(4000);
    check(
      'firefox crashing: history survives reload',
      (await page.locator('#root').innerText()).length > 1000,
    );
    check(
      'firefox crashing: no page errors after reload',
      errors.length === 0,
      errors.slice(0, 2).join(' | '),
    );
  }
  await newChatWithModel(page);
  await chatTurn(page, `R10FF-${Date.now()}-OK`);
  check('firefox chat: exact reply renders', true);
  check('firefox chat: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await context.close();
}
await firefoxBrowser.close();

console.log(failures === 0 ? 'RECOVERY-VERIFY PASS' : `RECOVERY-VERIFY FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
