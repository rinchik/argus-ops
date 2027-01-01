// Live chat-settlement proof against the deployed app.
// One lane, two distinct turns, no reload-recovery tricks.
// Measures server busy->idle -> Stop hidden (composer usable),
// which isolates terminal-event settlement from model latency:
// a poll-only settlement shows up as ~15s, a terminal-event
// settlement as well under 3s. Also checks that typing makes
// Send enabled and that each send saves exactly one assistant
// entry in native history. Run inside the pinned Playwright
// 1.52.0 image, --network host:
//   docker run --rm --network host -v "$PWD/scripts:/scripts:ro" \
//     mcr.microsoft.com/playwright:v1.52.0-noble sh -c '
//     cd /tmp && npm init -y >/dev/null 2>&1 &&
//     npm install --ignore-scripts playwright-core@1.52.0 >/dev/null 2>&1 &&
//     cp /scripts/settlement-browser-verify.mjs . &&
//     ARGUS_BROWSER_ONLY=chromium-desktop node settlement-browser-verify.mjs'
// Redacted output: elapsed times and counts only, never prompt text.
import { chromium, firefox } from 'playwright-core';

const BASE = process.env.ARGUS_BROWSER_BASE ?? 'http://127.0.0.1:18090';
const lanes = {
  'chromium-desktop': { engine: chromium, viewport: { width: 1440, height: 900 } },
  'firefox-desktop': { engine: firefox, viewport: { width: 1440, height: 900 } },
  'chromium-phone': { engine: chromium, viewport: { width: 390, height: 844 }, isMobile: true },
  'firefox-phone': { engine: firefox, viewport: { width: 390, height: 844 }, isMobile: true },
};
const laneName = process.env.ARGUS_BROWSER_ONLY ?? 'chromium-desktop';
const lane = lanes[laneName];
if (!lane) throw new Error(`Unknown lane ${laneName}`);
const SETTLE_BUDGET_MS = 3000;

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const browser = await lane.engine.launch();
const context = await browser.newContext({
  viewport: lane.viewport,
  ...(lane.isMobile
    ? {
        ...(lane.engine === chromium ? { isMobile: true } : {}),
        hasTouch: true,
      }
    : {}),
});
const page = await context.newPage();
const consoleErrors = [];
const badResponses = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => consoleErrors.push(String(err)));
page.on('response', (res) => {
  if (res.status() >= 400) badResponses.push(`${res.status()} ${new URL(res.url()).pathname}`);
});

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#root', { timeout: 15_000 });

const catalog = await page.evaluate(async () =>
  (await fetch('/v1/native-resources/models')).json(),
);
const model = catalog.models.find((m) => m.id === catalog.defaultModel) ?? catalog.models[0];
check('settlement: default model available', Boolean(model), model?.id ?? 'none');
if (!model) process.exit(1);

if (lane.isMobile) {
  const toggle = page.getByRole('button', { name: /show sidebar/i }).first();
  if ((await toggle.count()) === 1 && (await toggle.isVisible())) await toggle.click();
}
await page.getByRole('button', { name: 'New chat' }).first().click();
await page.waitForSelector('.chat-input-textarea', { timeout: 15_000 });
const modelButton = page
  .locator('button')
  .filter({ hasText: model.name ?? model.id })
  .first();
await modelButton.click();
await page.waitForTimeout(800);
await page
  .locator('button')
  .filter({ hasText: model.name ?? model.id })
  .nth(1)
  .click();
await page.waitForTimeout(800);

async function activeBusy(ref) {
  return page.evaluate(async (r) => {
    const res = await fetch(`/v1/native-sessions/${encodeURIComponent(r)}/active-task`);
    return res.ok ? (await res.json()).busy : null;
  }, ref);
}

async function sendTurn(token) {
  const textarea = page.locator('.chat-input-textarea');
  await textarea.fill(`Reply with exactly: ${token}`);
  const send = page.getByRole('button', { name: 'Send', exact: true }).first();
  check(
    `settlement: ${token.split('-').at(-1).toLowerCase()} Send enabled while typing`,
    (await send.count()) === 1 && (await send.isEnabled()),
  );
  const started = Date.now();
  // Pause after fill: Firefox fires composition start/end on fill,
  // and the composer deliberately ignores Enter within 100ms of
  // composition end (IME candidate confirmation). A real user
  // pauses longer than that before pressing Enter.
  await page.waitForTimeout(250);
  if (lane.isMobile) {
    // Mobile Enter is a newline; sending is the Send button.
    await send.click();
  } else {
    await textarea.press('Enter');
  }
  // New-chat promotion is async and updates the URL via SPA replace:
  // poll page.url() from Node (waitForFunction is blocked by CSP
  // in Firefox and waitForURL expects a navigation).
  const promoteDeadline = Date.now() + 30_000;
  while (!new URL(page.url()).searchParams.has('session') && Date.now() < promoteDeadline) {
    await page.waitForTimeout(250);
  }
  const ref = new URL(page.url()).searchParams.get('session');
  check('settlement: session bound after send', Boolean(ref));
  // Poll busy from the send itself (not after the answer renders,
  // which can race task completion), and wait for the answer in
  // parallel via locator count.
  let sawBusy = false;
  let busyIdleAt = null;
  let textSeen = false;
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (!textSeen && (await page.getByText(token, { exact: false }).count()) >= 2) textSeen = true;
    const busy = await activeBusy(ref);
    if (busy === true) sawBusy = true;
    else if (busy === false && sawBusy) {
      busyIdleAt = Date.now();
      break;
    }
    await page.waitForTimeout(250);
  }
  check(
    `settlement: ${token.split('-').at(-1).toLowerCase()} server busy cycle observed`,
    busyIdleAt !== null,
  );
  if (!textSeen) {
    // The assistant entry can land via the post-run history load a
    // moment after busy flips; wait for it instead of failing.
    await page
      .getByText(token, { exact: false })
      .nth(1)
      .waitFor({ timeout: 15_000 })
      .catch(() => {});
    textSeen = (await page.getByText(token, { exact: false }).count()) >= 2;
  }
  check(`settlement: ${token.split('-').at(-1).toLowerCase()} answer rendered`, textSeen);
  if (busyIdleAt === null) return;
  await page
    .getByRole('button', { name: 'Stop', exact: true })
    .first()
    .waitFor({ state: 'hidden', timeout: 15_000 });
  const delta = Date.now() - busyIdleAt;
  check(
    `settlement: ${token.split('-').at(-1).toLowerCase()} composer usable after terminal event`,
    delta < SETTLE_BUDGET_MS,
    `busy-idle->Stop-hidden ${delta}ms (budget ${SETTLE_BUDGET_MS}ms), turn ${Date.now() - started}ms`,
  );
}

const stamp = Date.now();
await sendTurn(`SETTLE-${stamp}-ONE`);
await sendTurn(`SETTLE-${stamp}-TWO`);

const ref = new URL(page.url()).searchParams.get('session');
const history = await page.evaluate(
  async (r) =>
    (await fetch(`/v1/native-sessions/${encodeURIComponent(r)}/history?limit=20`)).json(),
  ref,
);
const assistantCount = (history.entries ?? []).filter(
  (e) => e.type === 'message' && e.role === 'assistant',
).length;
check(
  'settlement: one saved assistant entry per send',
  assistantCount === 2,
  `got ${assistantCount}`,
);

await page.reload({ waitUntil: 'load' });
await page.waitForSelector('.chat-input-textarea', { timeout: 30_000 });
await page.waitForTimeout(3000);
const body = await page.locator('#root').innerText();
check(
  'settlement: both answers persist after reload',
  body.includes(`SETTLE-${stamp}-ONE`) && body.includes(`SETTLE-${stamp}-TWO`),
);
check(
  'settlement: no page/console errors',
  consoleErrors.length === 0,
  [...badResponses.slice(0, 3), ...consoleErrors.slice(0, 2)].join(' | '),
);

await browser.close();
process.exit(failures ? 1 : 0);
