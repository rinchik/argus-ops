import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type { Approval } from '../api/types.js';
import { EmptyState, ErrorState, Loading } from '../components/ui.js';

type Tab = 'resources' | 'memory' | 'files' | 'terminals' | 'approvals';

/**
 * Native panels (04.9e5c): read-only views over the real
 * /v1/native-* routes plus approval decisions. Providers
 * that are not configured surface the API's error honestly
 * instead of showing synthetic data.
 */
export function NativePanels() {
  const [tab, setTab] = useState<Tab>('resources');
  const [state, setState] = useState<{ loading: boolean; error: string | null }>({
    loading: true,
    error: null,
  });
  const [resources, setResources] = useState<Record<string, unknown>[]>([]);
  const [models, setModels] = useState<{ id: string; provider: string; available: boolean }[]>([]);
  const [memory, setMemory] = useState<
    { id: string; text: string; revision: number; updatedAt: string }[]
  >([]);
  const [roots, setRoots] = useState<
    { name: string; handle: string; kind: string; sizeBytes: number | null }[]
  >([]);
  const [terminals, setTerminals] = useState<string[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);

  const load = useCallback(async () => {
    setState({ loading: true, error: null });
    try {
      if (tab === 'resources') {
        const [inventory, modelPage] = await Promise.all([
          api.nativeResourceInventory(),
          api.nativeModels(),
        ]);
        setResources(inventory.resources);
        setModels(modelPage.models);
      } else if (tab === 'memory') {
        setMemory((await api.nativeMemory()).records);
      } else if (tab === 'files') {
        setRoots((await api.nativeFileRoots()).roots);
      } else if (tab === 'terminals') {
        setTerminals((await api.nativeTerminals()).active);
      } else {
        setApprovals((await api.approvals()).items.filter((a) => a.status === 'pending'));
      }
      setState({ loading: false, error: null });
    } catch (err) {
      setState({
        loading: false,
        error: err instanceof ApiError ? err.message : 'failed to load panel',
      });
    }
  }, [tab]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (approval: Approval, decision: 'approved' | 'denied') => {
    try {
      await api.decideApproval(approval.id, decision);
      await load();
    } catch (err) {
      setState({
        loading: false,
        error: err instanceof ApiError ? err.message : 'decision failed',
      });
    }
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: 'resources', label: 'Resources' },
    { id: 'memory', label: 'Memory' },
    { id: 'files', label: 'Files' },
    { id: 'terminals', label: 'Terminals' },
    { id: 'approvals', label: 'Approvals' },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <h1>Native panels</h1>
        <p className="muted">
          Real worker-backed views. Unconfigured providers report their error.
        </p>
      </div>
      <div className="filter-bar" role="tablist" aria-label="Native panels">
        {tabs.map((item) => (
          <button
            key={item.id}
            role="tab"
            aria-selected={tab === item.id}
            className="btn"
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {state.error ? (
        <ErrorState error={new Error(state.error)} onRetry={() => void load()} />
      ) : null}
      {state.loading ? <Loading /> : null}
      {!state.loading && !state.error && tab === 'resources' ? (
        <>
          {models.length === 0 ? (
            <EmptyState title="No allowlisted models." />
          ) : (
            <ul>
              {models.map((model) => (
                <li key={model.id}>
                  {model.id} ({model.provider}){model.available ? '' : ' — unavailable'}
                </li>
              ))}
            </ul>
          )}
          {resources.length === 0 ? (
            <EmptyState title="No discovered resources." />
          ) : (
            <ul>
              {resources.map((resource, index) => (
                <li key={index}>{JSON.stringify(resource)}</li>
              ))}
            </ul>
          )}
        </>
      ) : null}
      {!state.loading && !state.error && tab === 'memory' ? (
        memory.length === 0 ? (
          <EmptyState title="No memory records." />
        ) : (
          <ul>
            {memory.map((record) => (
              <li key={record.id}>
                {record.text} <span className="muted">rev {record.revision}</span>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {!state.loading && !state.error && tab === 'files' ? (
        roots.length === 0 ? (
          <EmptyState title="No file roots configured." />
        ) : (
          <ul>
            {roots.map((root) => (
              <li key={root.handle}>
                {root.name} ({root.kind})
              </li>
            ))}
          </ul>
        )
      ) : null}
      {!state.loading && !state.error && tab === 'terminals' ? (
        terminals.length === 0 ? (
          <EmptyState title="No active terminals." />
        ) : (
          <ul>
            {terminals.map((id) => (
              <li key={id} className="mono">
                {id}
              </li>
            ))}
          </ul>
        )
      ) : null}
      {!state.loading && !state.error && tab === 'approvals' ? (
        approvals.length === 0 ? (
          <EmptyState title="No pending approvals." />
        ) : (
          <ul>
            {approvals.map((approval) => (
              <li key={approval.id}>
                {approval.action} {approval.details ?? ''}
                <button
                  type="button"
                  className="btn"
                  onClick={() => void decide(approval, 'approved')}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void decide(approval, 'denied')}
                >
                  Deny
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}
