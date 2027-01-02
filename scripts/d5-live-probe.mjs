// D5 live probe (R.21-R.24, R.16): read-only chat turns against
// the deployed native app. Fresh chats only; no approvals,
// mutations, or credential handling. Redacted output: counts,
// statuses and elapsed times only — never prompt/answer text.
// Run inside the pinned Playwright 1.52.0 image, --network host.
//
// Pi-hole proof: parse the JSON in tool-role history entries
// (not a transcript substring search, which matches the user's
// own question), require blocked (status GRAVITY) rows, then
// verify the final saved assistant answer renders those domains
// in the same order. A prompt-only marker proves nothing.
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

function entryText(entry) {
  return (entry.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join(' ');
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
  // Wait for a real busy -> idle cycle; a timeout is a failure,
  // not a pass-through to history checks on a half-finished run.
  const historyDeadline = Date.now() + 420_000;
  let busySeen = false;
  let completed = false;
  while (Date.now() < historyDeadline) {
    const state = await page.evaluate(async (r) => {
      const res = await fetch(`/v1/native-sessions/${encodeURIComponent(r)}/active-task`);
      return res.ok ? await res.json() : null;
    }, ref);
    if (state?.busy) busySeen = true;
    else if (busySeen) {
      completed = true;
      break;
    }
    await page.waitForTimeout(1000);
  }
  check(
    `${label}: busy cycle completed`,
    completed,
    `${Date.now() - started}ms busySeen=${busySeen}`,
  );
  if (!completed) return { ref, history: { entries: [] }, tools: [], assistants: [] };
  const history = await page.evaluate(
    async (r) =>
      (await fetch(`/v1/native-sessions/${encodeURIComponent(r)}/history?limit=200`)).json(),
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

/** Parse queries JSON out of tool-role entries. Returns the
 *  blocked rows (status GRAVITY) from the richest result, or
 *  null when no tool returned a queries payload. */
function blockedQueriesFromTools(tools) {
  let best = null;
  for (const tool of tools) {
    if (tool.isError) continue;
    for (const block of tool.content ?? []) {
      if (block.type !== 'text' || typeof block.text !== 'string') continue;
      const start = block.text.indexOf('{');
      const end = block.text.lastIndexOf('}');
      if (start < 0 || end <= start) continue;
      try {
        const parsed = JSON.parse(block.text.slice(start, end + 1));
        if (Array.isArray(parsed.queries) && parsed.queries.length > 0) {
          const blocked = parsed.queries.filter((row) => row.status === 'GRAVITY');
          if (!best || blocked.length > best.length) best = blocked;
        }
      } catch {
        // Not a queries JSON block; keep scanning.
      }
    }
  }
  return best;
}

const pihole = await sendAndWait('Give me the latest 10 blocked queries in Pi-hole', 'pihole');
const blocked = blockedQueriesFromTools(pihole.tools);
check(
  'pihole: tool returned blocked queries',
  Array.isArray(blocked) && blocked.length > 0,
  `blockedRows=${blocked?.length ?? 0}`,
);
if (Array.isArray(blocked) && blocked.length > 0) {
  const wanted = blocked.slice(0, 10);
  const finalAnswer = entryText(pihole.assistants.at(-1) ?? {});
  // Domains must appear in the final answer in tool order.
  let cursor = 0;
  let rendered = 0;
  for (const row of wanted) {
    if (typeof row.domain !== 'string') continue;
    const idx = finalAnswer.indexOf(row.domain, cursor);
    if (idx < 0) break;
    rendered += 1;
    cursor = idx + row.domain.length;
  }
  check(
    'pihole: final assistant answer renders blocked domains in order',
    rendered === wanted.length,
    `rendered=${rendered} wanted=${wanted.length} toolRows=${blocked.length}`,
  );
  // The saved answer must survive reload with the same content.
  const ref = pihole.ref;
  if (ref) {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.chat-input-textarea', { timeout: 30_000 });
    await page.waitForTimeout(2000);
    const reloaded = await page.evaluate(
      async (r) =>
        (await fetch(`/v1/native-sessions/${encodeURIComponent(r)}/history?limit=200`)).json(),
      ref,
    );
    const reloadedFinal = entryText(
      (reloaded.entries ?? []).filter((e) => e.role === 'assistant').at(-1) ?? {},
    );
    check('pihole: final answer persists after reload', reloadedFinal === finalAnswer);
  }
}

// Fresh chat for SSH: "Check the Dell server" (read-only).
const dell = await sendAndWait('Check the Dell server', 'dell');
const dellTools = dell.tools.map(entryText).join('\n');
check(
  'dell: tool results contain uptime evidence',
  /uptime/i.test(dellTools),
  `toolResults=${dell.tools.length}`,
);

const whoami = await sendAndWait('Run whoami and report the exact output', 'whoami');
const whoamiTools = whoami.tools.map(entryText).join('\n');
check(
  'whoami: tool results contain worker output',
  /worker/.test(whoamiTools),
  `toolResults=${whoami.tools.length}`,
);
check('probe: no page/console errors', errors.length === 0, errors.slice(0, 2).join(' | '));

await browser.close();
process.exit(failures ? 1 : 0);
