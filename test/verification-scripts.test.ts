import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Negative control: live verification must never decide an
// approval (approve/deny) — that would affect unrelated real
// pending requests. Deliberate decisions live in synthetic
// unit tests only. These scripts must stay decision-free.
const LIVE_SCRIPTS = [
  'scripts/recovery-live-verify.mjs',
  'scripts/memory-live-check.mjs',
  'scripts/recovery-browser-verify.mjs',
  'scripts/stop-repro.mjs',
  'scripts/title-history-browser-verify.mjs',
];

describe('live verification scripts', () => {
  for (const script of LIVE_SCRIPTS) {
    it(`${script} never approves or denies an approval`, () => {
      const text = readFileSync(script, 'utf8');
      expect(text).not.toContain('/decide');
      expect(text).not.toMatch(/decision:\s*['"](?:approved|denied)['"]/);
      expect(text).not.toMatch(/['"]decision['"]/);
    });
    it(`${script} does not print raw assistant text or request bodies`, () => {
      const text = readFileSync(script, 'utf8');
      expect(text).not.toContain('ASSISTANT:');
      expect(text).not.toContain('postData()');
    });
  }
  it('recovery-live-verify waits for settlement without deciding', () => {
    const text = readFileSync('scripts/recovery-live-verify.mjs', 'utf8');
    expect(text).toContain('WITHOUT deciding any approval');
  });
  it('title/history checks cannot force, cancel or replay a send to recover', () => {
    const script = readFileSync('scripts/title-history-browser-verify.mjs', 'utf8');
    expect(script).not.toMatch(
      /document\.body\.innerText|force:\s*true|\.reload\(|\/cancel|['"]Stop['"]/,
    );
    expect(script).toContain('data-message-role="assistant"');
    expect(script).toContain('data-message-text');
    expect(script).not.toMatch(/\.body\.slice\(|\.url\(\)\.slice\(|error\.message\.slice\(/);
  });
});
