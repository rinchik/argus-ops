'use client';

import { argusFetch, listNativeModels } from '@/argus-api';
import type { EnabledModelsModelView, EnabledModelsProviderView } from '@/lib/enabled-models';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/hooks/useI18n';
import type { EnabledModelsView } from '@/lib/enabled-models';
import {
  enabledModelsBulkActions,
  enabledModelsProviderToggle,
  filterEnabledModels,
  findProviderView,
  isLastEnabledModel,
} from './enabled-models-helpers';
import { ConfigButton, ConfigSwitch } from './SettingsUi';

/**
 * Model switches backed by pi's `enabledModels` setting.
 *
 * Every switch writes through `/api/models/enabled` right away, like the login
 * controls in the same panel and unlike the models.json editor around them,
 * which buffers until Save. Requests are serialized: each one is a
 * read-modify-write of one settings key, so overlapping edits from the same
 * panel could otherwise lose one of them.
 */

/** Shape of `POST /api/models/refresh`, mirroring `CatalogRefreshResult`. */
interface Failure {
  /** Translation key for a known refusal. */
  messageKey?: string;
  /** Raw server text for everything else. */
  message?: string;
}

export interface EnabledModelsController {
  view: EnabledModelsView | null;
  loading: boolean;
  /** Control currently waiting on the server, or null when idle. */
  pending: string | null;
  failure: Failure | null;
  setModels: (key: string, refs: string[], enabled: boolean) => void;
  setProvider: (providerId: string, enabled: boolean) => void;
  clearScope: () => void;
  pruneStale: () => void;
  /** Re-read after models.json changed under the panel. */
  refresh: () => void;
  /** Re-verify the stored patterns after models.json was saved. */
  resync: (
    renames: { from: string; to: string }[],
    modelRenames: { from: string; to: string }[],
  ) => void;
}

type MutationBody =
  | { op: 'models'; refs: string[]; enabled: boolean }
  | { op: 'provider'; provider: string; enabled: boolean }
  | { op: 'clear' }
  | { op: 'prune' }
  | {
      op: 'resync';
      renames: { from: string; to: string }[];
      modelRenames: { from: string; to: string }[];
      fullyEnabled: string[];
    };

const FAILURE_KEYS: Record<string, string> = {
  'last-model': 'models.enabledLastModel',
  'project-scope': 'models.enabledProjectScope',
};

/** Minimal glob matching for Pi enabledModels patterns
 *  (`*`, `?`, `[...]`), case-insensitive, against
 *  `provider/id` or bare `id` — mirroring Pi's resolver. */
function globMatches(pattern: string, value: string): boolean {
  let regex = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '*') regex += '.*';
    else if (char === '?') regex += '.';
    else if (char === '[') {
      const close = pattern.indexOf(']', i + 1);
      if (close > i + 1) {
        regex += pattern.slice(i, close + 1);
        i = close;
      } else {
        regex += '\\[';
      }
    } else {
      regex += char.replace(/[.+^${}()|\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${regex}$`, 'i').test(value);
}

function isPatternEnabled(
  patterns: readonly string[] | undefined,
  provider: string,
  id: string,
): boolean {
  if (!patterns || patterns.length === 0) return true;
  return patterns.some((p) => globMatches(p, `${provider}/${id}`) || globMatches(p, id));
}

function buildEnabledView(
  models: { id: string; provider: string; name: string }[],
  patterns: readonly string[] | undefined,
): EnabledModelsView {
  const byProvider = new Map<string, EnabledModelsModelView[]>();
  for (const model of models) {
    const ref = `${model.provider}/${model.id}`;
    const entry = {
      ref,
      id: model.id,
      name: model.name,
      enabled: isPatternEnabled(patterns, model.provider, model.id),
    };
    byProvider.set(model.provider, [...(byProvider.get(model.provider) ?? []), entry]);
  }
  const providers: EnabledModelsProviderView[] = [...byProvider.entries()].map(
    ([id, providerModels]) => ({
      id,
      name: id,
      kind: 'builtin' as const,
      enabledCount: providerModels.filter((model) => model.enabled).length,
      models: providerModels,
    }),
  );
  return {
    allEnabled: providers.every((provider) => provider.enabledCount === provider.models.length),
    patterns: patterns ? [...patterns] : null,
    stalePatterns: [],
    enabledTotal: providers.reduce((sum, provider) => sum + provider.enabledCount, 0),
    availableTotal: providers.reduce((sum, provider) => sum + provider.models.length, 0),
    providers,
    scope: 'global',
    settingsPath: 'settings.json',
    editable: true,
  };
}

/** Compute the next explicit pattern list from the current
 *  view and a mutation: exact `provider/id` refs for every
 *  enabled model, or [] (key removed) when all are enabled. */
function nextPatterns(view: EnabledModelsView, body: MutationBody): string[] {
  const enabled = new Set<string>();
  for (const provider of view.providers) {
    for (const model of provider.models) {
      if (model.enabled) enabled.add(model.ref);
    }
  }
  if (body.op === 'models') {
    for (const ref of body.refs) {
      if (body.enabled) enabled.add(ref);
      else enabled.delete(ref);
    }
  } else if (body.op === 'provider') {
    for (const provider of view.providers) {
      if (provider.id !== body.provider) continue;
      for (const model of provider.models) {
        if (body.enabled) enabled.add(model.ref);
        else enabled.delete(model.ref);
      }
    }
  } else if (body.op === 'clear') {
    return [];
  }
  // 'prune' / 'resync' keep the current enabled set; stale
  // patterns are re-derived from the model list on reload.
  const all = view.providers.flatMap((provider) => provider.models.map((model) => model.ref));
  if (all.every((ref) => enabled.has(ref))) return [];
  return [...enabled].sort();
}

async function saveEnabledPatterns(patterns: string[]): Promise<string[]> {
  const data = await argusFetch<{ patterns: string[] }>('/v1/native-resources/enabled-models', {
    method: 'POST',
    body: JSON.stringify({ patterns }),
  });
  return data.patterns;
}

export function useEnabledModels(cwd?: string | null): EnabledModelsController {
  const [view, setView] = useState<EnabledModelsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const pendingRef = useRef<string | null>(null);
  const queuedRef = useRef<{ key: string; body: MutationBody } | null>(null);
  const mutateRef = useRef<((key: string, body: MutationBody) => void) | null>(null);

  const [reloadKey, setReloadKey] = useState(0);
  const modelsRef = useRef<{ id: string; provider: string; name: string }[]>([]);
  const viewRef = useRef<EnabledModelsView | null>(null);
  viewRef.current = view;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    listNativeModels()
      .then(({ models, enabledModels }) => {
        const list = models.map((model) => ({ ...model, name: model.name ?? model.id }));
        modelsRef.current = list;
        setView(buildEnabledView(list, enabledModels));
        setFailure(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setFailure({ message: error instanceof Error ? error.message : String(error) });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [cwd, reloadKey]);

  const mutate = useCallback(
    (key: string, body: MutationBody) => {
      // A save can land while a switch is still in flight; queue it rather than
      // dropping it, or the panel keeps describing the previous models.json.
      if (pendingRef.current) {
        queuedRef.current = { key, body };
        return;
      }
      pendingRef.current = key;
      setPending(key);
      setFailure(null);
      void (async () => {
        try {
          const current = viewRef.current;
          if (!current) return;
          const patterns = await saveEnabledPatterns(nextPatterns(current, body));
          setView(buildEnabledView(modelsRef.current, patterns));
        } catch (error) {
          setFailure({ message: error instanceof Error ? error.message : String(error) });
        } finally {
          pendingRef.current = null;
          setPending(null);
          const queued = queuedRef.current;
          queuedRef.current = null;
          if (queued) mutateRef.current?.(queued.key, queued.body);
        }
      })();
    },
    [cwd],
  );

  mutateRef.current = mutate;

  const setModels = useCallback(
    (key: string, refs: string[], enabled: boolean) => {
      mutate(key, { op: 'models', refs, enabled });
    },
    [mutate],
  );

  const setProvider = useCallback(
    (providerId: string, enabled: boolean) => {
      mutate(`provider:${providerId}`, { op: 'provider', provider: providerId, enabled });
    },
    [mutate],
  );

  const clearScope = useCallback(() => mutate('clear', { op: 'clear' }), [mutate]);
  const pruneStale = useCallback(() => mutate('prune', { op: 'prune' }), [mutate]);
  const refresh = useCallback(() => setReloadKey((key) => key + 1), []);
  // Resync writes and returns the fresh view, so it doubles as the reload
  // models.json needs after a save. The providers that are fully enabled right
  // now are the intent to preserve across whatever the save changed.
  const resync = useCallback(
    (renames: { from: string; to: string }[], modelRenames: { from: string; to: string }[]) => {
      const fullyEnabled = (view?.providers ?? [])
        .filter(
          (provider) =>
            provider.models.length > 0 && provider.enabledCount === provider.models.length,
        )
        .map((provider) => provider.id);
      mutate('resync', { op: 'resync', renames, modelRenames, fullyEnabled });
    },
    [mutate, view],
  );

  return {
    view,
    loading,
    pending,
    failure,
    setModels,
    setProvider,
    clearScope,
    pruneStale,
    refresh,
    resync,
  };
}

/** Panel-wide note shown while `enabledModels` narrows the selector. */
export function EnabledModelsBanner({ controller }: { controller: EnabledModelsController }) {
  const { t } = useI18n();
  const { view, pending } = controller;
  if (!view) return null;
  const scoped = !view.allEnabled;
  const stale = view.stalePatterns.length;
  if (!scoped && stale === 0) return null;

  return (
    <div className="enabled-models-banner">
      <span
        className="enabled-models-banner-text"
        {...(stale > 0 ? { title: t('models.enabledStaleHint') } : {})}
      >
        {/* Name the setting and the file that holds it: the count alone left
            the user guessing where the panel wrote, and both read the same in
            every language. A long path is what gets cut, never the numbers. */}
        <code className="enabled-models-banner-key" title={view.settingsPath}>
          {view.settingsPath}
        </code>
        <code className="enabled-models-banner-facts">
          {`· enabledModels ${view.enabledTotal}/${view.availableTotal}`}
          {stale > 0 && ` · ${t('models.enabledStale', { count: stale })}`}
        </code>
      </span>
      {view.editable && stale > 0 && (
        <ConfigButton
          size="small"
          onClick={controller.pruneStale}
          disabled={pending !== null}
          title={t('models.enabledPruneHint')}
        >
          {t('models.enabledPrune')}
        </ConfigButton>
      )}
      {view.editable && scoped && (
        <ConfigButton
          size="small"
          onClick={controller.clearScope}
          disabled={pending !== null}
          title={t('models.enabledClearHint')}
        >
          {t('models.enabledClear')}
        </ConfigButton>
      )}
    </div>
  );
}

/**
 * The single switch a models.json provider gets, for its detail header next to
 * the provider's own buttons.
 *
 * Such a provider has no rows of its own — the panel edits its models directly
 * — so this switch is the whole control, and it is checked only while every one
 * of those models is enabled. Why it cannot move is a tooltip, not a paragraph.
 */
export function EnabledModelsProviderSwitch({
  providerId,
  controller,
}: {
  providerId: string;
  controller: EnabledModelsController;
}) {
  const { t } = useI18n();
  const { view, loading, pending, failure } = controller;
  const provider = findProviderView(view, providerId);
  const message = failure ? (failure.messageKey ? t(failure.messageKey) : failure.message) : null;

  if (loading && !view) return null;
  // Missing from the runtime: edits not saved yet, no models, or a key that
  // does not work — never a sign-in, so do not send the user looking for one.
  if (!provider) {
    return (
      <ConfigSwitch
        checked={false}
        disabled
        label={t('models.enabledCustomEmpty')}
        onChange={() => {}}
      />
    );
  }

  const toggle = enabledModelsProviderToggle(view, provider);
  return (
    <>
      {message && <span className="enabled-models-switch-error">{message}</span>}
      <ConfigSwitch
        checked={toggle.checked}
        loading={pending === `provider:${provider.id}`}
        disabled={pending !== null || toggle.blocked}
        label={
          toggle.reason
            ? t(FAILURE_KEYS[toggle.reason])
            : t('models.enabledProviderToggle', { provider: provider.name })
        }
        onChange={(checked) => controller.setProvider(provider.id, checked)}
      />
    </>
  );
}

/** Per-model switches for a provider that owns its own model list. */
/**
 * State for the "refresh catalog" button.
 *
 * pi's built-in model lists are frozen at the SDK version pi-web pins, so a
 * model a provider shipped after that release only appears once the pi.dev
 * catalog overlay has been fetched — see `lib/model-catalog-refresh.ts` (#914).
 * The button is the whole feature: nothing refreshes catalogs on its own.
 */
function useCatalogRefresh(providerId: string, onChanged: () => void) {
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // A note describes the provider it was produced for, never the next one.
  useEffect(() => setNote(null), [providerId]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setNote(null);
    // Local inference only: no upstream catalog refresh.
    setNote('models.catalogUnchanged');
    setRefreshing(false);
  }, [providerId, onChanged]);

  return { refreshing, note, refresh };
}

export function EnabledModelsSection({
  providerId,
  controller,
}: {
  providerId: string;
  controller: EnabledModelsController;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const { view, loading, pending, failure } = controller;
  const provider = findProviderView(view, providerId);
  const catalog = useCatalogRefresh(providerId, controller.refresh);

  useEffect(() => setQuery(''), [providerId]);

  if (loading && !view) {
    return <div className="enabled-models-empty">{t('agents.modelsLoading')}</div>;
  }
  if (!provider) {
    return failure?.message ? (
      <div className="enabled-models-error">{failure.message}</div>
    ) : (
      <div className="enabled-models-empty">{t('models.enabledUnavailable')}</div>
    );
  }

  const shown = filterEnabledModels(provider.models, query);
  const bulk = enabledModelsBulkActions(view, shown);
  const filtered = shown.length !== provider.models.length;
  const busy = pending !== null;
  const bulkKey = `provider:${provider.id}`;
  // A provider-wide action is resolved server-side so models the browser has
  // not seen yet follow it too; a filtered action names its rows explicitly.
  const runBulk = (enabled: boolean, refs: string[]) => {
    if (filtered) controller.setModels(bulkKey, refs, enabled);
    else controller.setProvider(provider.id, enabled);
  };

  return (
    <div className="enabled-models-section">
      <div className="enabled-models-header">
        <span className="enabled-models-title">{t('models.enabledSection')}</span>
        <span className="enabled-models-count">
          {t('models.enabledCount', {
            enabled: provider.enabledCount,
            total: provider.models.length,
          })}
        </span>
        <ConfigButton
          size="small"
          disabled={busy || !bulk.canEnable}
          onClick={() => runBulk(true, bulk.enableRefs)}
        >
          {filtered ? t('models.enableShown') : t('models.enableAll')}
        </ConfigButton>
        <ConfigButton
          size="small"
          disabled={busy || !bulk.canDisable}
          title={
            !bulk.canDisable && bulk.disableRefs.length > 0
              ? t('models.enabledLastModel')
              : undefined
          }
          onClick={() => runBulk(false, bulk.disableRefs)}
        >
          {filtered ? t('models.disableShown') : t('models.disableAll')}
        </ConfigButton>
        <ConfigButton
          size="small"
          disabled={busy || catalog.refreshing}
          title={t('models.refreshCatalogHint')}
          onClick={catalog.refresh}
        >
          {catalog.refreshing ? t('models.refreshingCatalog') : t('models.refreshCatalog')}
        </ConfigButton>
      </div>

      {catalog.note && <div className="enabled-models-note">{t(catalog.note)}</div>}

      {!view?.editable && (
        <div className="enabled-models-note">{t('models.enabledProjectScope')}</div>
      )}
      {failure && (
        <div className="enabled-models-error">
          {failure.messageKey ? t(failure.messageKey) : failure.message}
        </div>
      )}

      {provider.models.length > 8 && (
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('models.enabledFilterPlaceholder', { count: provider.models.length })}
          aria-label={t('models.enabledFilter')}
          className="enabled-models-filter"
        />
      )}
      <div className="enabled-models-list">
        {shown.length === 0 ? (
          <div className="enabled-models-empty">{t('models.enabledNoMatches')}</div>
        ) : (
          shown.map((model) => {
            const lastOne = isLastEnabledModel(view, model);
            return (
              <div key={model.ref} className="enabled-models-row">
                <span className="enabled-models-row-text">
                  <span className="enabled-models-row-name">{model.name}</span>
                  <code className="enabled-models-row-id">{model.id}</code>
                </span>
                {model.thinkingPin && (
                  <span className="enabled-models-pin" title={t('models.enabledPinHint')}>
                    {model.thinkingPin}
                  </span>
                )}
                <ConfigSwitch
                  checked={model.enabled}
                  loading={pending === model.ref}
                  disabled={busy || !view?.editable || lastOne}
                  label={
                    lastOne
                      ? t('models.enabledLastModel')
                      : t('models.enabledToggle', { model: model.name })
                  }
                  onChange={(checked) => controller.setModels(model.ref, [model.ref], checked)}
                />
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
