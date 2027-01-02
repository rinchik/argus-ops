// D5 live probe (R.21-R.24, R.16): read-only chat turns against
// the deployed native app. Fresh chats only; no approvals,
// mutations, or credential handling. Redacted output: counts,
// statuses and elapsed times only — never prompt/answer text.
// Run inside the pinned Playwright 1.52.0 image, --network host.
import { chromium } from 'playwright-core';

const BASE = process.env.ARGUS_BROWSER_BASE ?? 'http://127.0.0.1:18090';
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (err) => errors.push(String(err).slice(0, 160)));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text().slice(0, 160));
});

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#root', { timeout: 15_000 });
const catalog = await page.evaluate(async () =>
  (await fetch('/v1/native-resources/models')).json(),
);
const model = catalog.models.find((m) => m.id === catalog.defaultModel) ?? catalog.models[0];
check('probe: default model available', Boolean(model), model?.id ?? 'none');

async function newChat() {
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await page.waitForSelector('.chat-input-textarea', { timeout: 15_000 });
  if (model) {
    const modelButton = page
      .locator('button')
      .filter({ hasText: model.name ?? model.id })
      .first();
    // The selector loads after the textarea; wait for it.
    const deadline = Date.now() + 10_000;
    while ((await modelButton.count()) === 0 && Date.now() < deadline) {
      await page.waitForTimeout(250);
    }
    if ((await modelButton.count()) === 1) {
      await modelButton.click();
      await page.waitForTimeout(600);
      const second = page
        .locator('button')
        .filter({ hasText: model.name ?? model.id })
        .nth(1);
      if ((await second.count()) === 1) await second.click();
      await page.waitForTimeout(600);
    }
  }
}

async function sendAndWait(prompt, label) {
  await newChat();
  const started = Date.now();
  const textarea = page.locator('.chat-input-textarea');
  await textarea.fill(prompt);
  await page.waitForTimeout(250);
  const send = page.getByRole('button', { name: 'Send', exact: true }).first();
  check(`${label}: Send enabled`, (await send.count()) === 1 && (await send.isEnabled()));
  await textarea.press('Enter');
  const deadline = Date.now() + 30_000;
  while (!new URL(page.url()).searchParams.has('session') && Date.now() < deadline) {
    await page.waitForTimeout(250);
  }
  const ref = new URL(page.url()).searchParams.get('session');
  check(`${label}: session bound`, Boolean(ref));
  if (!ref) return { ref: null, history: { entries: [] }, tools: [], assistants: [] };
  // Wait for the task to complete via the active-task endpoint.
  const historyDeadline = Date.now() + 420_000;
  let busySeen = false;
  while (Date.now() < historyDeadline) {
    const state = await page.evaluate(async (r) => {
      const res = await fetch(`/v1/native-sessions/${encodeURIComponent(r)}/active-task`);
      return res.ok ? await res.json() : null;
    }, ref);
    if (state?.busy) busySeen = true;
    else if (busySeen) break;
    await page.waitForTimeout(1000);
  }
  check(`${label}: busy cycle observed`, busySeen, `${Date.now() - started}ms`);
  const history = await page.evaluate(
    async (r) =>
      (await fetch(`/v1/native-sessions/${encodeURIComponent(r)}/history?limit=50`)).json(),
    ref,
  );
  const assistants = (history.entries ?? []).filter((e) => e.role === 'assistant');
  const tools = (history.entries ?? []).filter((e) => e.role === 'tool');
  check(
    `${label}: assistant answer persisted`,
    assistants.length >= 1,
    `answers=${assistants.length}`,
  );
  check(`${label}: tool results present`, tools.length >= 1, `toolResults=${tools.length}`);
  return { ref, history, tools, assistants };
}

const pihole = await sendAndWait('Give me the latest 10 blocked queries in Pi-hole', 'pihole');
const piholeText = JSON.stringify(pihole.history.entries ?? []);
check('pihole: history contains blocked-query evidence', /blocked/i.test(piholeText));

// Fresh chat for SSH: "Check the Dell server" (read-only).
const dell = await sendAndWait('Check the Dell server', 'dell');
check(
  'dell: history contains uptime evidence',
  /uptime/i.test(JSON.stringify(dell.history.entries ?? [])),
);

const whoami = await sendAndWait('Run whoami and report the exact output', 'whoami');
check(
  'whoami: history contains worker output',
  /worker/.test(JSON.stringify(whoami.history.entries ?? [])),
);
check('probe: no page/console errors', errors.length === 0, errors.slice(0, 2).join(' | '));

await browser.close();
process.exit(failures ? 1 : 0);
