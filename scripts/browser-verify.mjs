// Containerized browser verification (P.5b) against the live
// Argus app. Run with --network host so loopback:8090 is the
// app under test (no separate preflight; failures are real):
// The Playwright image ships browsers but not playwright-core; install the
// pinned version into a scratch dir first, then run the script from there:
//   docker run --rm --network host -v "$PWD/scripts:/scripts:ro" \
//     mcr.microsoft.com/playwright:v1.52.0-noble sh -c '
//     cd /tmp && npm init -y >/dev/null 2>&1 &&
//     npm install --ignore-scripts playwright-core@1.52.0 >/dev/null 2>&1 &&
//     cp /scripts/browser-verify.mjs . && ARGUS_BROWSER_CHAT=1 node browser-verify.mjs'
// Asserts rendered UI state and API effects, not HTTP 200 alone.
// Redacted output only: no prompts, session content, or secrets.
import { chromium } from 'playwright-core';

const BASE = process.env.ARGUS_BROWSER_BASE ?? 'http://127.0.0.1:18090';
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => consoleErrors.push(String(err)));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('#root', { timeout: 10_000 });
await page.waitForTimeout(1500);
check('app renders workspace shell', (await page.locator('#root').innerText()).length > 50);

// Real profile model catalog through the API the UI consumes.
const catalog = await page.evaluate(async () => {
  const res = await fetch('/v1/native-resources/models');
  return res.json();
});
check('models: 10 profile models', catalog.models?.length === 10, `got ${catalog.models?.length}`);
check(
  'models: ollama provider, real default',
  catalog.defaultProvider === 'ollama' && typeof catalog.defaultModel === 'string',
  `${catalog.defaultProvider}/${catalog.defaultModel}`,
);
check('models: no synthetic local provider', !catalog.models?.some((m) => m.provider === 'local'));

// Health versions are real, not 0.0.0.
const health = await page.evaluate(async () => (await fetch('/v1/health')).json());
check(
  'health: real versions',
  health.appVersion !== '0.0.0' && health.piVersion === '1.12.0',
  JSON.stringify(health),
);

// Inventory includes configured packages.
const inventory = await page.evaluate(async () =>
  (await fetch('/v1/native-resources/inventory')).json(),
);
const configured =
  inventory.resources?.filter((r) => r.provenance === 'settings.json packages') ?? [];
check('inventory: 6 configured packages', configured.length === 6, `got ${configured.length}`);

// File roots carry canonical display paths.
const roots = await page.evaluate(async () => (await fetch('/v1/native-files/roots')).json());
check(
  'file roots: canonical display path',
  roots.roots?.some((r) => r.path === '/Volumes/Projects/workspace'),
  JSON.stringify(roots.roots?.map((r) => r.path)),
);

// Session list renders (existing native sessions).
const sessions = await page.evaluate(async () =>
  (await fetch('/v1/native-sessions?limit=5')).json(),
);
check(
  'sessions: native discovery returns rows',
  (sessions.items?.length ?? 0) > 0,
  `got ${sessions.items?.length}`,
);

// UI shows session rows.
await page.waitForTimeout(1000);
const bodyText = await page.locator('#root').innerText();
check('UI: session sidebar renders content', bodyText.length > 100);

// Rendered chat workflow (CHAT_CORE_REPAIR C.4). Runs only
// when an exact expected assistant reply is supplied
// (synthetic fake model): ARGUS_BROWSER_CHAT_EXPECTED and
// ARGUS_BROWSER_CHAT_PROMPT. Asserts the reply appears in
// the rendered chat and that history loads after reload,
// not just that APIs return 200.
if (process.env.ARGUS_BROWSER_CHAT_EXPECTED && process.env.ARGUS_BROWSER_CHAT_PROMPT) {
  const expected = process.env.ARGUS_BROWSER_CHAT_EXPECTED;
  const prompt = process.env.ARGUS_BROWSER_CHAT_PROMPT;
  const badHistory = [];
  page.on('response', (res) => {
    if (res.url().includes('/history') && !res.ok())
      badHistory.push(`${res.status()} ${res.url()}`);
  });
  const failedRequests = [];
  page.on('requestfailed', (req) => {
    if (req.url().includes('/v1/')) failedRequests.push(req.url());
  });
  await page.getByRole('button', { name: 'New', exact: true }).first().click();
  await page.waitForSelector('.chat-input-textarea', { timeout: 10_000 });
  await page.locator('.chat-input-textarea').fill(prompt);
  await page.locator('.chat-input-textarea').press('Enter');
  await page.getByText(expected, { exact: false }).first().waitFor({ timeout: 60_000 });
  check('chat: first prompt renders expected assistant reply in the UI', true);
  // Second consecutive message in the same session. Wait for
  // the Stop control to disappear first: until the previous
  // run settles (reconcile tick), Enter would steer/queue
  // instead of submitting a new task.
  await page
    .getByRole('button', { name: 'Stop', exact: true })
    .first()
    .waitFor({ state: 'hidden', timeout: 45_000 });
  await page.locator('.chat-input-textarea').fill(prompt);
  await page.locator('.chat-input-textarea').press('Enter');
  await page.getByText(expected, { exact: false }).first().waitFor({ timeout: 60_000 });
  check(
    'chat: second prompt accepted without an error notice',
    !/Run failed|worker rejected/i.test(await page.locator('#root').innerText()),
  );
  // Reload: full history must load from the native session file.
  // (load, not networkidle: the SSE stream stays open.)
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#root', { timeout: 10_000 });
  await page.getByText(expected, { exact: false }).first().waitFor({ timeout: 30_000 });
  check('chat: assistant reply persists in history after reload', true);
  check('chat: no failed history requests', badHistory.length === 0, badHistory.join(' | '));
  check(
    'chat: no failed /v1 requests during chat',
    failedRequests.length === 0,
    failedRequests.slice(0, 3).join(' | '),
  );
} else if (process.env.ARGUS_BROWSER_CHAT === '1') {
  // Deployed-app recovery check against the real profile catalog:
  // two distinct exact-reply turns, model_change persistence, reload
  // history, and a second model turn. Unique tokens only.
  const model = catalog.models.find((m) => m.id === catalog.defaultModel) ?? catalog.models[0];
  check('chat: default model available in catalog', Boolean(model), model?.id ?? 'none');
  const sendTurn = async (token) => {
    await page.locator('.chat-input-textarea').fill(`Reply with exactly: ${token}`);
    await page.locator('.chat-input-textarea').press('Enter');
    await page.getByText(token, { exact: false }).nth(1).waitFor({ timeout: 180_000 });
    await page
      .getByRole('button', { name: 'Stop', exact: true })
      .first()
      .waitFor({ state: 'hidden', timeout: 180_000 });
  };
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await page.waitForSelector('.chat-input-textarea', { timeout: 10_000 });
  // Explicitly select the catalog model: a fresh New chat must not
  // depend on an unloaded default.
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
  const token1 = `RECOVERY-${Date.now()}-ONE`;
  const token2 = `RECOVERY-${Date.now()}-TWO`;
  await sendTurn(token1);
  check('chat: first turn renders assistant reply', true);
  await sendTurn(token2);
  check('chat: second distinct turn renders assistant reply', true);
  const ref = new URL(page.url()).searchParams.get('session');
  const history = await page.evaluate(async (r) => {
    const res = await fetch(`/v1/native-sessions/${r}/history?limit=20`);
    return res.json();
  }, ref);
  const texts = JSON.stringify(history.entries ?? []);
  check(
    'chat: both replies persisted in native history',
    texts.includes(token1) && texts.includes(token2),
  );
  check(
    'chat: model_change records exact provider/id',
    (history.entries ?? []).some(
      (e) => e.type === 'model_change' && e.provider === model.provider && e.modelId === model.id,
    ),
    `${model.provider}/${model.id}`,
  );
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.chat-input-textarea', { timeout: 30_000 });
  await page.waitForTimeout(5000);
  check(
    'chat: both replies persist after reload',
    (await page.getByText(token1, { exact: false }).count()) >= 1 &&
      (await page.getByText(token2, { exact: false }).count()) >= 1,
  );
} else {
  console.log(
    'SKIP chat workflow (set ARGUS_BROWSER_CHAT_EXPECTED/PROMPT for synthetic model, or ARGUS_BROWSER_CHAT=1)',
  );
}

// Mobile viewport: New chat is enabled and the composer renders.
{
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  await mobile.goto(BASE, { waitUntil: 'load' });
  await mobile.waitForTimeout(3000);
  const newChat = mobile.getByRole('button', { name: 'New chat' }).first();
  check(
    'mobile: New chat button present and enabled',
    (await newChat.count()) === 1 && (await newChat.isEnabled()),
  );
  // On narrow viewports the sidebar is an off-canvas drawer; open it.
  const toggle = mobile.getByRole('button', { name: /show sidebar/i }).first();
  if ((await toggle.count()) === 1) await toggle.click();
  await newChat.scrollIntoViewIfNeeded();
  await newChat.click();
  await mobile.waitForSelector('.chat-input-textarea', { timeout: 10_000 });
  check('mobile: composer renders after New chat', true);
  await mobile.close();
}

check('no page console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

await browser.close();
console.log(failures === 0 ? 'BROWSER-VERIFY PASS' : `BROWSER-VERIFY FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
