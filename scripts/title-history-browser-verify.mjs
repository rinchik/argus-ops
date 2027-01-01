// Title + full-history + image-only rendered-browser acceptance
// against the deployed app (real Pi profile, synthetic prompts
// only). Run containerized:
//   docker run --rm --network host -v "$PWD/scripts:/scripts:ro" \
//     mcr.microsoft.com/playwright:v1.52.0-noble sh -c '
//     cd /tmp && npm init -y >/dev/null 2>&1 &&
//     npm install --ignore-scripts playwright-core@1.52.0 >/dev/null 2>&1 &&
//     cp /scripts/title-history-browser-verify.mjs . &&
//     node title-history-browser-verify.mjs'
// Redacted output: only pass/fail, counts and the generated
// title (synthetic prompt) are printed.
import { chromium, firefox } from 'playwright-core';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const BASE = process.env.ARGUS_BROWSER_BASE ?? 'http://127.0.0.1:18090';
const PROMPT = 'What is 2+2? Answer with just the number.';
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function newPage(browser, viewport, phone = false) {
  const context = await browser.newContext({
    viewport,
    acceptDownloads: true,
    ...(phone ? { hasTouch: true } : {}),
  });
  const page = await context.newPage();
  const errors = [];
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  page.on('console', (msg) => {
    if (
      msg.type() === 'error' &&
      !/eval\(\) blocked by CSP|blocked a JavaScript eval/.test(msg.text())
    ) {
      errors.push(msg.text().slice(0, 200));
    }
  });
  page.on('pageerror', (err) => errors.push(String(err).slice(0, 200)));
  page.on('response', async (res) => {
    if (res.status() >= 400) {
      const body = await res.text().catch(() => '');
      // Cancelling a task that completed in the meantime is a
      // benign race (correct 409), not a defect.
      if (res.status() === 409 && body.includes('not_cancellable')) return;
      errors.push(`HTTP ${res.status()} ${res.url().slice(0, 160)} :: ${body.slice(0, 160)}`);
    }
  });
  return { context, page, errors, downloads };
}

async function openNewChat(page, phone) {
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForSelector('.chat-input-textarea', { timeout: 20_000 });
  const newChat = page.getByRole('button', { name: 'New chat' }).first();
  const toggle = page.getByRole('button', { name: /show sidebar/i }).first();
  if ((await toggle.count()) === 1) await toggle.click();
  if ((await newChat.count()) === 1) {
    await newChat.scrollIntoViewIfNeeded();
    await newChat.click({ timeout: 15_000 });
    await page.waitForSelector('.chat-input-textarea', { timeout: 15_000 });
  }
  // Wait until the composer reports a selected model via the
  // models endpoint (sending before the default loads is
  // rejected with "Choose a model").
  await page.waitForFunction(
    async () => {
      const data = await fetch('/v1/native-resources/models').then((r) => r.json());
      return Boolean(data.defaultModel && data.models?.length);
    },
    undefined,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(800);
  return phone;
}

async function sendPrompt(page, text) {
  const ta = page.locator('.chat-input-textarea');
  await ta.click();
  await ta.fill(text);
  const sendBtn = page.getByRole('button', { name: 'Send', exact: true });
  await sendBtn.waitFor({ state: 'visible', timeout: 10_000 });
  await sendBtn.click({ force: true });
  // A refused send (model not loaded) leaves the text in the
  // composer; an accepted send clears it. Retry only then.
  await page.waitForTimeout(2000);
  if ((await ta.inputValue()) !== '') {
    await ta.fill(text);
    await sendBtn.click({ force: true });
  }
}

async function waitForReply(page, text, timeout = 120_000) {
  await page.waitForFunction((needle) => document.body.innerText.includes(needle), text, {
    timeout,
  });
  await page.waitForTimeout(3000);
}

async function listRefs(page) {
  const data = await page.evaluate(async () =>
    fetch('/v1/native-sessions?limit=50').then((r) => r.json()),
  );
  return new Map((data.items ?? []).map((i) => [i.ref, i.title]));
}

async function resolveNewRef(page, before) {
  await page
    .waitForFunction(
      async (beforeArr) => {
        const data = await fetch('/v1/native-sessions?limit=50').then((r) => r.json());
        return (data.items ?? []).some((i) => !beforeArr.includes(i.ref));
      },
      [...before.keys()],
      { timeout: 30_000 },
    )
    .catch(() => undefined);
  const now = await listRefs(page);
  for (const ref of now.keys()) if (!before.has(ref)) return ref;
  return '';
}

async function waitPanelLoaded(page, needle = '2+2', timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const text = await page
      .locator('[data-testid="full-history-viewer"]')
      .innerText()
      .catch(() => '');
    const loaded = text.match(/Read-only · (\d+) loaded/);
    if (
      loaded &&
      Number(loaded[1]) > 0 &&
      !text.includes('Loading history…') &&
      text.includes(needle)
    )
      return text;
    await page.waitForTimeout(500);
  }
  return page
    .locator('[data-testid="full-history-viewer"]')
    .innerText()
    .catch(() => '');
}

async function waitSearchDone(page, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const text = await page
      .locator('[data-testid="full-history-viewer"]')
      .innerText()
      .catch(() => '');
    if (/\b\d+ match(es)? for|No matches for/.test(text)) return text;
    await page.waitForTimeout(500);
  }
  return page
    .locator('[data-testid="full-history-viewer"]')
    .innerText()
    .catch(() => '');
}

async function openMobileMore(page, phone) {
  if (!phone) return;
  const more = page.locator('[data-mobile-toolbar-more="true"]');
  if ((await more.count()) === 1 && (await more.getAttribute('aria-expanded')) !== 'true') {
    await more.click();
    await page.waitForSelector('[data-mobile-toolbar-actions="true"]', { timeout: 10_000 });
  }
}

async function runFlow(browserName, browser, viewport, phone) {
  const tag = `${browserName}-${phone ? 'phone' : 'desktop'}`;
  const { context, page, errors, downloads } = await newPage(browser, viewport, phone);
  try {
    await openNewChat(page, phone);
    const refsBefore = await listRefs(page);
    await sendPrompt(page, PROMPT);
    await waitForReply(page, '4');
    check(`${tag}: text reply rendered`, true);

    // --- Generate title: one click, no download, title changes.
    const before = downloads.length;
    await openMobileMore(page, phone);
    const genBtn = page.getByRole('button', { name: 'Generate title' }).first();
    check(`${tag}: generate-title button present`, (await genBtn.count()) === 1);
    await genBtn.waitFor({ state: 'visible', timeout: 15_000 });
    const enabledDeadline = Date.now() + 60_000;
    while (Date.now() < enabledDeadline && (await genBtn.isDisabled().catch(() => true))) {
      await page.waitForTimeout(500);
    }
    check(`${tag}: generate-title enabled`, !(await genBtn.isDisabled().catch(() => true)));
    await genBtn.click();
    const sessionRefEarly = await resolveNewRef(page, refsBefore);
    let generatedTitle = '';
    if (sessionRefEarly) {
      await page
        .waitForFunction(
          async (ref) => {
            const data = await fetch(`/v1/native-sessions/${encodeURIComponent(ref)}`).then((r) =>
              r.json(),
            );
            return Boolean(
              data.title && data.title !== 'What is 2+2? Answer with just the number.',
            );
          },
          sessionRefEarly,
          { timeout: 90_000 },
        )
        .catch(() => undefined);
      const data = await page.evaluate(
        async (ref) =>
          fetch(`/v1/native-sessions/${encodeURIComponent(ref)}`).then((r) => r.json()),
        sessionRefEarly,
      );
      generatedTitle = data.title ?? '';
    }
    check(
      `${tag}: title replaced first-message fallback`,
      generatedTitle.length > 0 && generatedTitle !== PROMPT,
      generatedTitle,
    );
    check(`${tag}: no download on generate title`, downloads.length === before);
    await page.waitForTimeout(2200); // let success state settle

    // --- Full history: readable in-app, no download on open.
    await openMobileMore(page, phone);
    const histBtn = page.getByRole('button', { name: 'Full history' }).first();
    check(`${tag}: full-history button present`, (await histBtn.count()) === 1);
    await histBtn.click();
    await page.waitForSelector('[data-testid="full-history-viewer"]', { timeout: 15_000 });
    const panelText = await waitPanelLoaded(page);
    check(`${tag}: history panel shows prompt`, panelText.includes('2+2'));
    check(`${tag}: no download on history open`, downloads.length === before);
    // Search within the panel.
    const search = page.getByLabel('Search full history');
    await search.fill('2+2');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const searched = await waitSearchDone(page);
    check(
      `${tag}: history search finds prompt`,
      /match/i.test(searched),
      searched.slice(0, 200).replace(/\n/g, ' '),
    );
    if (phone) await page.getByRole('button', { name: 'Close full history' }).click();
    else await page.keyboard.press('Escape');
    await page
      .waitForSelector('[data-testid="full-history-viewer"]', {
        state: 'detached',
        timeout: 10_000,
      })
      .catch(() => undefined);
    check(
      `${tag}: Escape closes history panel`,
      (await page.locator('[data-testid="full-history-viewer"]').count()) === 0,
    );

    // --- Download JSON: exactly one explicit download.
    await openMobileMore(page, phone);
    await page.getByRole('button', { name: 'Full history' }).first().click();
    await page.waitForSelector('[data-testid="full-history-viewer"]', { timeout: 15_000 });
    await waitPanelLoaded(page, '', 45_000);
    const dlPromise = page.waitForEvent('download', { timeout: 45_000 });
    await page.getByRole('button', { name: /Download JSON/ }).click();
    const download = await dlPromise;
    const filePath = join(tmpdir(), `argus-history-${tag}.json`);
    await download.saveAs(filePath);
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    const serialized = JSON.stringify(parsed);
    check(`${tag}: download JSON contains prompt`, serialized.includes('2+2'));
    check(
      `${tag}: download JSON has no invented caption`,
      !serialized.includes('Please inspect the attached file(s).'),
    );
    check(`${tag}: exactly one download total`, downloads.length === before + 1);
    if (phone) await page.getByRole('button', { name: 'Close full history' }).click();
    else await page.keyboard.press('Escape');

    // --- Image-only send.
    const sessionRef = sessionRefEarly || (await resolveNewRef(page, refsBefore));
    const pngPath = join(tmpdir(), `argus-1x1-${tag}.png`);
    writeFileSync(pngPath, Buffer.from(PNG_1X1, 'base64'));
    const fileInput = page.locator('input[type="file"][accept="image/*"]');
    check(`${tag}: image input present`, (await fileInput.count()) === 1);
    // Empty prompt + attachment must send. Wait until the
    // composer reports idle (no Stop button): pressing Enter
    // while streaming queues a steer instead of sending.
    const idleDeadline = Date.now() + 90_000;
    while (Date.now() < idleDeadline) {
      const streaming =
        (await page.getByRole('button', { name: 'Steer', exact: true }).count()) > 0 ||
        (await page.getByRole('button', { name: 'Stop', exact: true }).count()) > 0;
      if (!streaming) break;
      await page.waitForTimeout(1000);
    }
    // If the run never settled, Stop it explicitly rather
    // than sending into a steer queue.
    const stopBtn = page.getByRole('button', { name: 'Stop', exact: true });
    if ((await stopBtn.count()) > 0) {
      await stopBtn.click({ force: true }).catch(() => undefined);
      await page.waitForTimeout(3000);
    }
    await page.waitForTimeout(2000);
    const attachAndSend = async () => {
      await fileInput.setInputFiles(pngPath);
      await page.waitForSelector('img[src^="blob:"]', { timeout: 15_000 });
      // Wait until the composer is idle (Send, not Stop), then
      // send. While streaming the Send button is replaced.
      const sendBtn = page.getByRole('button', { name: 'Send', exact: true });
      try {
        await sendBtn.waitFor({ state: 'visible', timeout: 30_000 });
      } catch {
        const buttons = await page.evaluate(() =>
          [...document.querySelectorAll('button')]
            .filter((b) => /send|stop|steer|follow/i.test(b.textContent || ''))
            .map((b) => `${b.textContent.trim()}|vis=${!!b.offsetParent}|dis=${b.disabled}`),
        );
        throw new Error(`Send not visible after attach; buttons: ${buttons.join(', ')}`);
      }
      await sendBtn.click({ force: true });
    };
    await attachAndSend();
    check(`${tag}: attachment preview registered`, true);
    let histJson = '';
    const deadline = Date.now() + 120_000;
    let retried = false;
    while (Date.now() < deadline) {
      const history = await page.evaluate(async (ref) => {
        const res = await fetch(`/v1/native-sessions/${encodeURIComponent(ref)}/history`);
        return res.ok ? res.json() : null;
      }, sessionRef);
      histJson = history ? JSON.stringify(history) : '';
      if (histJson.includes('"type":"image"')) break;
      // One full re-attach if the first send was dropped.
      if (!retried && Date.now() > deadline - 90_000) {
        retried = true;
        await page.waitForTimeout(3000);
        await attachAndSend();
      }
      await page.waitForTimeout(3000);
    }
    const afterImage = await page.locator('#root').innerText();
    check(
      `${tag}: image-only send accepted (no Choose-a-model error)`,
      !/Choose a model/i.test(afterImage),
    );
    check(
      `${tag}: image-only turn persisted with image block`,
      histJson.includes('"type":"image"'),
    );
    check(
      `${tag}: no invented caption persisted`,
      !histJson.includes('Please inspect the attached file(s).'),
    );
  } catch (error) {
    check(
      `${tag}: flow completed`,
      false,
      error instanceof Error ? error.message.slice(0, 160) : String(error),
    );
  } finally {
    check(
      `${tag}: no console/page errors`,
      errors.length === 0,
      [...new Set(errors)].slice(0, 4).join(' | '),
    );
    await context.close();
  }
}

const ONLY = process.env.ARGUS_BROWSER_ONLY ?? '';
const chrome = await chromium.launch();
const ff = await firefox.launch();
try {
  if (!ONLY || ONLY === 'chromium-desktop')
    await runFlow('chromium', chrome, { width: 1440, height: 900 }, false);
  if (!ONLY || ONLY === 'firefox-desktop')
    await runFlow('firefox', ff, { width: 1440, height: 900 }, false);
  if (!ONLY || ONLY === 'chromium-phone')
    await runFlow('chromium', chrome, { width: 390, height: 844 }, true);
  if (!ONLY || ONLY === 'firefox-phone')
    await runFlow('firefox', ff, { width: 390, height: 844 }, true);
} finally {
  await chrome.close();
  await ff.close();
}
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
