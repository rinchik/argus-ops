import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  collectResourceInventory,
  parseFrontmatter,
  scanPackageDir,
  scanSkills,
} from '../src/pi/resources.js';
import { normalizeOllamaBaseUrl, resolveOllamaBaseUrl } from '../src/pi/ollama.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function setupAgent(): string {
  dir = mkdtempSync(join(tmpdir(), 'argus-resources-'));
  const agent = join(dir, 'agent');
  mkdirSync(join(agent, 'skills', 'disk-check'), { recursive: true });
  writeFileSync(
    join(agent, 'skills', 'disk-check', 'SKILL.md'),
    '---\nname: disk-check\ndescription: Check disk usage. Use for disk questions.\n---\n# Disk\n',
  );
  mkdirSync(join(agent, 'skills', 'bad-skill'), { recursive: true });
  writeFileSync(join(agent, 'skills', 'bad-skill', 'SKILL.md'), '# No frontmatter\n');
  mkdirSync(join(agent, 'extensions'), { recursive: true });
  writeFileSync(join(agent, 'extensions', 'hello.ts'), 'export default {};\n');
  mkdirSync(join(agent, 'prompts'), { recursive: true });
  writeFileSync(
    join(agent, 'prompts', 'review.md'),
    '---\ndescription: Review changes\nargument-hint: "[focus]"\n---\nReview $1\n',
  );
  writeFileSync(
    join(agent, 'settings.json'),
    JSON.stringify({
      defaultProvider: 'ollama',
      defaultModel: 'test-model',
      packages: ['npm:pi-memory@0.4.2'],
    }),
  );
  writeFileSync(
    join(agent, 'models.json'),
    JSON.stringify({
      providers: { ollama: { baseUrl: 'http://host.docker.internal:11434/v1' } },
    }),
  );
  // Credential material that must never be read into the inventory.
  writeFileSync(join(agent, 'auth.json'), '{"apiKey":"should-not-appear"}');
  mkdirSync(join(agent, 'sessions'), { recursive: true });
  writeFileSync(join(agent, 'sessions', 'secret.jsonl'), 'private\n');
  return agent;
}

describe('resources: frontmatter', () => {
  it('parses flat frontmatter and quoted values', () => {
    const fm = parseFrontmatter('---\nname: x\ndescription: "hi there"\n---\nbody');
    expect(fm.values).toEqual({ name: 'x', description: 'hi there' });
    expect(fm.body).toContain('body');
  });
});

describe('resources: inventory', () => {
  it('scans agent-dir skills, extensions, prompts and settings', () => {
    const agent = setupAgent();
    const inv = collectResourceInventory({ agentDir: agent, tools: ['read', 'ls'] });
    expect(inv.skills.map((s) => s.name).sort()).toEqual(['bad-skill', 'disk-check']);
    const disk = inv.skills.find((s) => s.name === 'disk-check');
    expect(disk?.valid).toBe(true);
    expect(disk?.description).toContain('disk usage');
    const bad = inv.skills.find((s) => s.name === 'bad-skill');
    expect(bad?.valid).toBe(false);
    expect(inv.extensions.map((e) => e.name)).toEqual(['hello']);
    expect(inv.promptTemplates[0]?.name).toBe('review');
    expect(inv.promptTemplates[0]?.argumentHint).toBe('[focus]');
    expect(inv.settings.available).toBe(true);
    expect(inv.settings.packages[0]?.source).toBe('npm:pi-memory@0.4.2');
    expect(inv.pi.tools).toEqual(['read', 'ls']);
  });

  it('never surfaces auth/session contents', () => {
    const agent = setupAgent();
    const inv = collectResourceInventory({ agentDir: agent, tools: ['read'] });
    const serialized = JSON.stringify(inv);
    expect(serialized).not.toContain('should-not-appear');
    expect(serialized).not.toContain('secret.jsonl');
  });

  it('flags missing dirs and invalid skills in diagnostics', () => {
    const agent = setupAgent();
    const inv = collectResourceInventory({
      agentDir: agent,
      tools: ['read'],
      extraSkillDirs: [join(dir, 'nope')],
    });
    expect(inv.missingDirs).toContain(join(dir, 'nope'));
    expect(inv.diagnostics.join(' ')).toMatch(/missing/);
    expect(inv.counts.invalid).toBeGreaterThan(0);
  });

  it('scans a package directory via its pi manifest', () => {
    const agent = setupAgent();
    const pkg = join(dir, 'my-pkg');
    mkdirSync(join(pkg, 'extensions'), { recursive: true });
    writeFileSync(join(pkg, 'extensions', 'tool.ts'), 'export {};\n');
    writeFileSync(
      join(pkg, 'package.json'),
      JSON.stringify({
        name: 'my-pkg',
        version: '1.0.0',
        dependencies: { 'some-dep': '^1.0.0' },
        pi: { extensions: ['./extensions/*.ts'] },
      }),
    );
    const scanned = scanPackageDir(pkg);
    expect(scanned?.name).toBe('my-pkg');
    expect(scanned?.extensions).toEqual(['./extensions/*.ts']);
    expect(scanned?.dependencies).toEqual({ 'some-dep': '^1.0.0' });
    const inv = collectResourceInventory({
      agentDir: agent,
      tools: ['read'],
      extraPackageDirs: [pkg],
    });
    expect(inv.packages.some((p) => p.name === 'my-pkg')).toBe(true);
    expect(inv.extensions.some((e) => e.path.endsWith('extensions/tool.ts'))).toBe(true);
  });

  it('scanSkills on a missing dir returns empty', () => {
    expect(scanSkills(join(tmpdir(), 'definitely-missing-argus'))).toEqual([]);
  });
});

describe('resources: ollama helpers', () => {
  it('normalizes and resolves base URLs from models.json', () => {
    const agent = setupAgent();
    expect(normalizeOllamaBaseUrl('http://h:11434/v1/')).toBe('http://h:11434');
    expect(resolveOllamaBaseUrl(agent)).toBe('http://host.docker.internal:11434');
    expect(resolveOllamaBaseUrl(undefined)).toBeNull();
  });
});

import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createApiServer } from '../src/api/server.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { createLogger } from '../src/logging/logger.js';

describe('native resources inventory route (05.5)', () => {
  it('serves discovered rows through the typed provider', async () => {
    const inventoryDir = mkdtempSync(join(tmpdir(), 'argus-inventory-'));
    const { db, fts5 } = openDatabase(join(inventoryDir, 'test.db'));
    runMigrations(db, fts5);
    const inventoryStore = new Store(db, fts5);
    const app = await createApiServer({
      store: inventoryStore,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
      startedAtMs: Date.now(),
    });
    try {
      const res = await app.inject({ method: 'GET', url: '/v1/native-resources/inventory' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ resources: [] });
    } finally {
      await app.close();
      inventoryStore.close();
      rmSync(inventoryDir, { recursive: true, force: true });
    }
  });
});
