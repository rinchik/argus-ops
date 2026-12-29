// Containerized browser verification (P.5b) against the live
// Argus app. Run with --network host so loopback:8090 is the
// app under test (no separate preflight; failures are real):
//   docker run --rm --network host -v "$PWD/scripts:/scripts:ro" \
//     mcr.microsoft.com/playwright:v1.52.0-noble \
//     node /scripts/browser-verify.mjs
// Asserts rendered UI state and API effects, not HTTP 200 alone.
// Redacted output only: no prompts, session content, or secrets.
import { chromium } from 'playwright-core';

const BASE = process.env.ARGUS_BROWSER_BASE ?? 'http://127.0.0.1:8090';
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

check('no page console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

await browser.close();
console.log(failures === 0 ? 'BROWSER-VERIFY PASS' : `BROWSER-VERIFY FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
