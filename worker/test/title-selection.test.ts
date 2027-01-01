import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearTitleObservations,
  matchInstalled,
  parseParameterCount,
  rankTitleCandidates,
  recordTitleObservation,
  selectTitleModel,
  type InstalledModelInfo,
  type TitleSelectionInventory,
} from '../src/title-selection.js';
import type { ProfileModel } from '../src/profile-models.js';

function model(partial: Partial<ProfileModel> & { id: string }): ProfileModel {
  return {
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    available: true,
    ...partial,
  } as ProfileModel;
}

const small = model({ id: 'small-2b', reasoning: false, contextWindow: 131072 });
const big = model({ id: 'big-30b', reasoning: true, contextWindow: 262144 });
const mid = model({ id: 'mid-8b', reasoning: true, contextWindow: 128000 });

function inventory(installed: InstalledModelInfo[], warm: string[] = []): TitleSelectionInventory {
  return { installed, warm: new Set(warm), fromMetadata: true };
}

describe('title model selection', () => {
  beforeEach(() => clearTitleObservations());

  it('picks the smallest installed model regardless of catalog order', () => {
    const selected = selectTitleModel(
      [big, mid, small],
      inventory([
        { name: 'big-30b', sizeBytes: 25_000_000_000, parameterSize: '30B' },
        { name: 'mid-8b', sizeBytes: 5_000_000_000, parameterSize: '8.5B' },
        { name: 'small-2b', sizeBytes: 1_674_000_000, parameterSize: '2.7B' },
      ]),
    );
    expect(selected?.model.id).toBe('small-2b');
  });

  it('excludes catalog models that are not installed when metadata is available', () => {
    const selected = selectTitleModel(
      [small, big],
      inventory([{ name: 'big-30b', sizeBytes: 25_000_000_000 }]),
    );
    expect(selected?.model.id).toBe('big-30b');
  });

  it('falls back to the catalog when metadata is unavailable', () => {
    const selected = selectTitleModel([big, small], { installed: [], fromMetadata: false });
    // No sizes: reasoning penalty puts the non-reasoning model first.
    expect(selected?.model.id).toBe('small-2b');
  });

  it('matches an implicit :latest only when the catalog id has no tag', () => {
    expect(matchInstalled('flint', [{ name: 'flint:latest' }])?.name).toBe('flint:latest');
    expect(matchInstalled('flint', [{ name: 'flint' }])?.name).toBe('flint');
    expect(matchInstalled('flint:1.0', [{ name: 'flint:latest' }])).toBeUndefined();
    expect(matchInstalled('flint:1.0', [{ name: 'flint:1.0' }])?.name).toBe('flint:1.0');
  });

  it('prefers a warm model only when its discounted cost wins', () => {
    const ranked = rankTitleCandidates(
      [small, big],
      inventory(
        [
          { name: 'small-2b', sizeBytes: 1_674_000_000 },
          { name: 'big-30b', sizeBytes: 25_000_000_000 },
        ],
        ['big-30b'],
      ),
    );
    // Warm 25 GB * 0.35 = 8.75 GB still loses to a 1.67 GB cold load.
    expect(ranked[0]?.model.id).toBe('small-2b');
    const warmSmall = rankTitleCandidates(
      [small, mid],
      inventory(
        [
          { name: 'small-2b', sizeBytes: 1_674_000_000 },
          { name: 'mid-8b', sizeBytes: 1_800_000_000 },
        ],
        ['small-2b'],
      ),
    );
    expect(warmSmall[0]?.model.id).toBe('small-2b');
  });

  it('uses parameter counts when sizes are blank', () => {
    const selected = selectTitleModel(
      [big, small],
      inventory([
        { name: 'big-30b', parameterSize: '30B' },
        { name: 'small-2b', parameterSize: '2.7B' },
      ]),
    );
    expect(selected?.model.id).toBe('small-2b');
    expect(parseParameterCount('8.5B')).toBeCloseTo(8.5e9);
    expect(parseParameterCount('')).toBeUndefined();
    expect(parseParameterCount('unknown')).toBeUndefined();
  });

  it('excludes image-only and non-completion models', () => {
    const visionOnly = model({ id: 'vision-only', input: ['image'] });
    expect(
      selectTitleModel([visionOnly, small], inventory([{ name: 'small-2b', sizeBytes: 1 }]))?.model
        .id,
    ).toBe('small-2b');
    expect(
      selectTitleModel(
        [small],
        inventory([{ name: 'small-2b', sizeBytes: 1, completion: false }]),
      ),
    ).toBeUndefined();
  });

  it('respects observations and drops them when the digest changes', () => {
    const inv = inventory([
      { name: 'small-2b', sizeBytes: 1_674_000_000, digest: 'd1' },
      { name: 'big-30b', sizeBytes: 25_000_000_000, digest: 'd1' },
    ]);
    recordTitleObservation(big, 'big-30b', 900, true, 'd1');
    // A 0.9 s observed warm title beats the cold small model.
    expect(selectTitleModel([small, big], inv)?.model.id).toBe('big-30b');
    const changed = inventory([
      { name: 'small-2b', sizeBytes: 1_674_000_000, digest: 'd1' },
      { name: 'big-30b', sizeBytes: 25_000_000_000, digest: 'd2' },
    ]);
    expect(selectTitleModel([small, big], changed)?.model.id).toBe('small-2b');
  });

  it('ignores a slow first observation (one-off cold load)', () => {
    const inv = inventory([
      { name: 'small-2b', sizeBytes: 1_674_000_000 },
      { name: 'mid-8b', sizeBytes: 5_000_000_000 },
    ]);
    recordTitleObservation(small, 'small-2b', 45_000, false);
    expect(selectTitleModel([small, mid], inv)?.model.id).toBe('small-2b');
  });

  it('breaks ties deterministically by provider then id', () => {
    const a = model({ id: 'zeta', reasoning: false });
    const b = model({ id: 'alpha', reasoning: false });
    const selected = selectTitleModel([a, b], { installed: [], fromMetadata: false });
    expect(selected?.model.id).toBe('alpha');
  });
});
