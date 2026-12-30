const STORAGE_KEY = 'pi-thinking-expanded';

// Broadcast so already-mounted ThinkingBlock instances update when the
// preference changes in the settings panel.
export const THINKING_EXPANDED_EVENT = 'pi-thinking-expanded-changed';

/**
 * Stored preference, or null when the operator has never chosen one.
 * An absent key is not a stored `false`: Pi's default
 * (`hideThinkingBlock: false`) shows thinking, so absence must
 * resolve to expanded. Only an explicit stored `false` hides it.
 */
export function getThinkingExpansionPreference(): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

export function isThinkingExpandedByDefault(): boolean {
  return getThinkingExpansionPreference() !== false;
}

export function setThinkingExpandedByDefault(expanded: boolean): void {
  window.localStorage.setItem(STORAGE_KEY, String(expanded));
  window.dispatchEvent(new Event(THINKING_EXPANDED_EVENT));
}
