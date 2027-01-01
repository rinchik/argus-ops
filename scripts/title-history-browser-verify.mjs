// Deployed acceptance in the pinned Playwright 1.52.0 Compose browser.
// ARGUS_BROWSER_ONLY selects one lane, e.g. chromium-desktop.
// ARGUS_BROWSER_CASE selects title, history or image. Default runs all.
// Each lane shares one fresh text turn for title/history. Images start fresh.
// Print only controlled stage names, statuses, counts and elapsed times.
import { chromium, firefox } from 'playwright-core';
import { readFileSync } from 'node:fs';

const BASE = process.env.ARGUS_BROWSER_BASE ?? 'http://127.0.0.1:18090';
const PROMPT = 'What is 2+2? Answer with just the number.';
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const selected = process.env.ARGUS_BROWSER_CASE || 'all';
const only = process.env.ARGUS_BROWSER_ONLY || '';
const lanes = {
  'chromium-desktop': chromium,
  'firefox-desktop': firefox,
  'chromium-phone': chromium,
  'firefox-phone': firefox,
};
if (
  !['all', 'title', 'history', 'image'].includes(selected) ||
  (only && !Object.hasOwn(lanes, only))
) {
  throw new Error('Unknown browser case or lane');
}
const wants = (name) => selected === 'all' || selected === name;
const button = (page, name) => page.getByRole('button', { name, exact: true });
const sessionPath = (ref) => '/v1/native-sessions/' + encodeURIComponent(ref);

class CheckFailure extends Error {}
function requireCheck(value, reason) {
  if (!value) throw new CheckFailure(reason);
}

async function get(page, path) {
  const result = await page.evaluate(async (url) => {
    const response = await fetch(url, { signal: globalThis.AbortSignal.timeout(10000) });
    return { status: response.status, data: response.ok ? await response.json() : null };
  }, path);
  requireCheck(result.data, 'GET failed HTTP ' + result.status);
  return result.data;
}

function post(page, path, timeout = 20000) {
  return page
    .waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname === path,
      { timeout },
    )
    .then(async (response) => {
      requireCheck(response.ok(), 'POST failed HTTP ' + response.status());
      return { body: response.request().postDataJSON(), data: await response.json() };
    });
}

async function openNewChat(page) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  const toggle = page.getByRole('button', { name: /show sidebar/i }).first();
  const create = button(page, 'New chat').first();
  await toggle.or(create).first().waitFor();
  if (await toggle.isVisible()) await toggle.click();
  await create.click();
  await page
    .locator('.model-selector.is-toolbar > button:enabled')
    .filter({ hasNotText: /^(Select model|No models)$/ })
    .waitFor();
  await page.locator('.chat-input-textarea').waitFor();
}

function exactText(entry, text) {
  return entry.content?.some((block) => block.type === 'text' && block.text?.trim() === text);
}

async function sendOnce(page, image, stage) {
  await openNewChat(page);
  if (image) {
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
      name: 'fixture.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG_1X1, 'base64'),
    });
    await page.locator('img[src^="blob:"]').first().waitFor();
  } else {
    await page.locator('.chat-input-textarea').fill(PROMPT);
  }
  stage('submit');
  const [created, submitted, uploaded] = await Promise.all([
    post(page, '/v1/native-sessions'),
    post(page, '/v1/tasks'),
    image
      ? page.waitForResponse(
          (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/v1/attachments',
        )
      : null,
    button(page, 'Send').click(),
  ]);
  const ref = created.data.ref;
  const { taskId } = submitted.data;
  const request = submitted.body;
  requireCheck(ref && taskId && request.nativeSessionRef === ref, 'wrong session or missing task');
  if (image) {
    const id = uploaded.ok() && (await uploaded.json()).attachment?.id;
    requireCheck(
      id &&
        request.prompt === '' &&
        request.attachmentIds?.length === 1 &&
        request.attachmentIds[0] === id,
      'image submission mismatch',
    );
  } else requireCheck(request.prompt === PROMPT, 'unexpected prompt');
  stage('task');
  const deadline = Date.now() + 240000;
  let last;
  for (;;) {
    const { task } = await get(page, '/v1/tasks/' + encodeURIComponent(taskId));
    requireCheck(task?.id === taskId, 'task mismatch');
    if (task.status === 'completed') break;
    requireCheck(
      ['queued', 'running'].includes(task.status),
      ['failed', 'cancelled', 'interrupted'].includes(task.status) ? task.status : 'unknown status',
    );
    if (last !== task.status) {
      last = task.status;
      stage(last);
    }
    requireCheck(Date.now() < deadline, 'task still active');
    await page.waitForTimeout(1500);
  }
  stage('persisted turn');
  const { entries } = await get(page, sessionPath(ref) + '/history');
  const users = entries.filter((e) => e.role === 'user');
  requireCheck(users.length === 1, 'expected exactly one user turn');
  if (image) {
    const blocks = users[0].content;
    requireCheck(
      blocks.filter((b) => b.type === 'image').length === 1 &&
        !blocks.some((b) => b.type === 'text' && b.text?.trim()),
      'missing image or invented caption',
    );
  } else {
    requireCheck(
      exactText(users[0], PROMPT) &&
        entries.filter((e) => e.role === 'assistant' && exactText(e, '4')).length === 1,
      'missing or duplicate persisted answer',
    );
    await page
      .locator('[data-message-role="assistant"] [data-message-text]')
      .filter({ hasText: /^\s*4\s*$/ })
      .waitFor();
  }
  stage('composer after completion');
  await button(page, 'Send').waitFor();
  return ref;
}

async function openMobileMore(page, phone) {
  if (!phone) return;
  const more = page.locator('[data-mobile-toolbar-more="true"]');
  if ((await more.count()) === 1 && (await more.getAttribute('aria-expanded')) !== 'true') {
    await more.click();
    await page.waitForSelector('[data-mobile-toolbar-actions="true"]', { timeout: 10_000 });
  }
}

async function title(page, phone, ref) {
  const path = sessionPath(ref);
  const previous = (await get(page, path)).title;
  await openMobileMore(page, phone);
  const [response] = await Promise.all([
    post(page, path + '/generate-title', 90000),
    button(page, 'Generate title').first().click(),
  ]);
  const { title, model, skipped } = response.data;
  requireCheck(
    !skipped && model && title?.trim() && title !== previous && title !== PROMPT,
    'title unchanged or skipped',
  );
  requireCheck((await get(page, path)).title === title, 'title did not persist');
}

async function history(page, phone, downloads) {
  await openMobileMore(page, phone);
  await button(page, 'Full history').first().click();
  const panel = page.getByTestId('full-history-viewer');
  await panel.getByText(PROMPT, { exact: true }).first().waitFor();
  requireCheck(downloads.length === 0, 'unexpected download on open');
  await panel.getByLabel('Search full history').fill('2+2');
  await button(panel, 'Search').click();
  await panel.getByText(/^[1-9]\d* match(es)? for/).waitFor();
  const close = async () => {
    if (phone) await button(panel, 'Close full history').click();
    else await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
  };
  await close();
  await openMobileMore(page, phone);
  await button(page, 'Full history').first().click();
  await panel.getByText(PROMPT, { exact: true }).first().waitFor();
  requireCheck(downloads.length === 0, 'unexpected download before export');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: /Download JSON/ }).click(),
  ]);
  const parsed = JSON.parse(readFileSync(await file.path(), 'utf8'));
  requireCheck(
    parsed.entries?.some((e) => e.role === 'user' && exactText(e, PROMPT)),
    'wrong export',
  );
  await close();
  requireCheck(downloads.length === 1, 'expected one download');
}

async function run(browser, lane, image) {
  const phone = lane.endsWith('-phone');
  const context = await browser.newContext({
    hasTouch: phone,
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const downloads = [];
  const errors = [];
  let sends = 0,
    titles = 0;
  page.on('request', (r) => {
    if (r.method() !== 'POST') return;
    const path = new URL(r.url()).pathname;
    if (path === '/v1/tasks') sends++;
    if (path.endsWith('/generate-title')) titles++;
  });
  page.on('download', (d) => downloads.push(d));
  page.on('pageerror', () => errors.push('page error'));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push('console error');
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push('HTTP ' + r.status());
  });
  const start = Date.now();
  const tag = lane + ' ' + (image ? 'image' : 'text');
  let current;
  function stage(name) {
    current = name;
    console.log('STEP', tag, current, Date.now() - start, 'ms');
  }
  async function check(name, action) {
    stage(name);
    try {
      const result = await action();
      console.log('PASS', tag, name);
      return result;
    } catch (error) {
      process.exitCode = 1;
      console.log(
        'FAIL',
        tag,
        current,
        error instanceof CheckFailure
          ? error.message
          : error.name === 'TimeoutError'
            ? 'timeout'
            : 'unexpected error',
      );
    }
  }
  try {
    const ref = await check('new chat', () => sendOnce(page, image, stage));
    if (ref && !image) {
      if (wants('title'))
        await check('title', async () => {
          await title(page, phone, ref);
          requireCheck(
            titles === 1 && downloads.length === 0,
            'unexpected title request or download count',
          );
        });
      if (wants('history')) await check('history', () => history(page, phone, downloads));
    }
    if (errors.length || sends !== 1) {
      process.exitCode = 1;
      console.log(
        'FAIL',
        tag,
        'task posts',
        sends,
        'browser errors',
        errors.length,
        [...new Set(errors)].join(', '),
      );
    }
  } finally {
    await context.close();
  }
}

for (const [lane, engine] of Object.entries(lanes)) {
  if (only && only !== lane) continue;
  const browser = await engine.launch();
  try {
    if (wants('title') || wants('history')) await run(browser, lane, false);
    if (wants('image')) await run(browser, lane, true);
  } finally {
    await browser.close();
  }
}
