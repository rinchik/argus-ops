import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getThinkingExpansionPreference,
  isThinkingExpandedByDefault,
  setThinkingExpandedByDefault,
  THINKING_EXPANDED_EVENT,
} from './thinking-expansion-preference';

beforeEach(() => {
  window.localStorage.clear();
});

describe('thinking expansion preference', () => {
  it('defaults to expanded when the key is absent (Pi hideThinkingBlock=false)', () => {
    expect(getThinkingExpansionPreference()).toBeNull();
    expect(isThinkingExpandedByDefault()).toBe(true);
  });

  it('honours an explicit stored false', () => {
    window.localStorage.setItem('pi-thinking-expanded', 'false');
    expect(getThinkingExpansionPreference()).toBe(false);
    expect(isThinkingExpandedByDefault()).toBe(false);
  });

  it('honours an explicit stored true', () => {
    window.localStorage.setItem('pi-thinking-expanded', 'true');
    expect(getThinkingExpansionPreference()).toBe(true);
    expect(isThinkingExpandedByDefault()).toBe(true);
  });

  it('setThinkingExpandedByDefault persists and broadcasts', () => {
    const onChange = vi.fn();
    window.addEventListener(THINKING_EXPANDED_EVENT, onChange);
    setThinkingExpandedByDefault(false);
    expect(window.localStorage.getItem('pi-thinking-expanded')).toBe('false');
    expect(isThinkingExpandedByDefault()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    window.removeEventListener(THINKING_EXPANDED_EVENT, onChange);
  });
});
