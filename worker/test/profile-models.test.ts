import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  loadProfileModelCatalog,
  modelInCatalog,
  resolveModelReference,
} from '../src/profile-models.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function profile(models: unknown, settings: unknown = {}): string {
  dir = mkdtempSync(join(tmpdir(), 'argus-profile-models-'));
  writeFileSync(join(dir, 'models.json'), JSON.stringify(models));
  writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings));
  return dir;
}

describe('profile model catalog (P.1a)', () => {
  it('returns all local-provider models with real metadata and defaults, stripping secrets', () => {
    const d = profile(
      {
        providers: {
          ollama: {
            baseUrl: 'http://127.0.0.1:11434/v1',
            api: 'openai-completions',
            apiKey: 'must-not-leak',
            headers: { Authorization: 'Bearer secret' },
            models: [
              {
                id: 'alpha:1',
                name: 'Alpha',
                contextWindow: 128000,
                maxTokens: 4096,
                input: ['text', 'image'],
                reasoning: true,
              },
              { id: 'beta', contextWindow: 32000 },
            ],
          },
          cloud: {
            baseUrl: 'https://api.example.test/v1',
            apiKey: 'cloud-secret',
            models: [{ id: 'cloud-1' }],
          },
        },
      },
      {
        defaultProvider: 'ollama',
        defaultModel: 'beta',
        defaultThinkingLevel: 'xhigh',
        enabledModels: ['ollama/*'],
        packages: ['npm:pi-memory'],
      },
    );
    const catalog = loadProfileModelCatalog(d, ['http://host.docker.internal:11434/v1']);
    expect(catalog.fromProfile).toBe(true);
    expect(catalog.models.map((m) => `${m.provider}/${m.id}`)).toEqual([
      'ollama/alpha:1',
      'ollama/beta',
    ]);
    expect(catalog.models[0]).toMatchObject({
      name: 'Alpha',
      contextWindow: 128000,
      input: ['text', 'image'],
      reasoning: true,
    });
    expect(JSON.stringify(catalog)).not.toMatch(/secret|apiKey|Authorization/);
    expect(catalog.defaultModel).toBe('beta');
    expect(catalog.defaultThinkingLevel).toBe('xhigh');
    expect(catalog.enabledModels).toEqual(['ollama/*']);
    expect(modelInCatalog(catalog, 'ollama', 'beta')).toBe(true);
    expect(modelInCatalog(catalog, 'cloud', 'cloud-1')).toBe(false);
  });

  it('keeps same model ids under different providers distinct', () => {
    const d = profile({
      providers: {
        a: { baseUrl: 'http://127.0.0.1:11434/v1', models: [{ id: 'shared' }] },
        b: { baseUrl: 'http://127.0.0.1:11434/v1', models: [{ id: 'shared' }] },
      },
    });
    const catalog = loadProfileModelCatalog(d, []);
    expect(catalog.models.map((m) => m.provider)).toEqual(['a', 'b']);
    expect(modelInCatalog(catalog, 'b', 'shared')).toBe(true);
  });

  it('resolves slash-containing IDs exactly, never by first-slash split', () => {
    const d = profile({
      providers: {
        ollama: {
          baseUrl: 'http://127.0.0.1:11434/v1',
          models: [{ id: 'hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M' }, { id: 'plain' }],
        },
      },
    });
    const catalog = loadProfileModelCatalog(d, ['http://host.docker.internal:11434/v1']);
    expect(
      resolveModelReference(catalog, 'ollama', 'hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M'),
    ).toEqual({
      provider: 'ollama',
      modelId: 'hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M',
    });
    // Without a provider the exact catalog ID still resolves.
    expect(
      resolveModelReference(catalog, undefined, 'hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M')?.provider,
    ).toBe('ollama');
    expect(resolveModelReference(catalog, undefined, 'ollama/plain')).toEqual({
      provider: 'ollama',
      modelId: 'plain',
    });
    expect(resolveModelReference(catalog, undefined, 'missing')).toBeNull();
  });

  it('reports no profile catalog when models.json is missing or invalid', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-profile-models-'));
    expect(loadProfileModelCatalog(dir).fromProfile).toBe(false);
    writeFileSync(join(dir, 'models.json'), '{bad');
    expect(loadProfileModelCatalog(dir).fromProfile).toBe(false);
  });
});

describe('per-model thinking levels (R.18)', () => {
  it('derives supported levels from thinkingLevelMap non-null entries only', () => {
    const d = profile({
      providers: {
        ollama: {
          baseUrl: 'http://127.0.0.1:11434/v1',
          models: [
            {
              id: 'glimmer',
              thinkingLevelMap: {
                off: null,
                minimal: null,
                low: 'low',
                medium: 'medium',
                high: 'high',
                xhigh: 'xhigh',
                max: null,
              },
            },
            { id: 'plain' },
          ],
        },
      },
    });
    const catalog = loadProfileModelCatalog(d, []);
    const glimmer = catalog.models.find((m) => m.id === 'glimmer')!;
    expect(glimmer.thinkingLevels).toEqual(['low', 'medium', 'high', 'xhigh']);
    expect(glimmer.thinkingLevelMap?.['max']).toBeNull();
    const plain = catalog.models.find((m) => m.id === 'plain')!;
    expect(plain.thinkingLevels).toBeUndefined();
    expect(plain.thinkingLevelMap).toBeUndefined();
  });
});
