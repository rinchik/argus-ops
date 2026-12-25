import { useEffect, useState } from 'react';

export interface ProfileOwnershipState {
  readonly owner: 'released' | 'browser' | 'cli' | 'uncertain';
  readonly epoch: number;
  readonly updatedAt: string;
}

/**
 * Browser/CLI handoff panel (task 05.8). Displays the
 * durable ownership state — never an optimistic release —
 * and blocks new browser execution while the CLI or an
 * uncertain state holds the profile. Acquire/release go
 * through the authenticated API; 409 is surfaced as-is.
 */
export function ProfileOwnership({
  loader,
  acquire,
  release,
}: {
  loader: () => Promise<ProfileOwnershipState>;
  acquire: (owner: 'browser' | 'cli') => Promise<ProfileOwnershipState>;
  release: () => Promise<ProfileOwnershipState>;
}) {
  const [state, setState] = useState<ProfileOwnershipState | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    loader()
      .then((value) => {
        if (!cancelled) setState(value);
      })
      .catch(() => {
        if (!cancelled) setError('Ownership state unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [loader]);
  if (error) return <section className="profile-ownership">{error}</section>;
  if (!state) return <section className="profile-ownership">Loading ownership…</section>;
  const blocked =
    state.owner === 'cli' || state.owner === 'uncertain' || state.owner === 'released';
  return (
    <section className="profile-ownership">
      <h2>Profile ownership</h2>
      <p>
        Current owner: <strong>{state.owner}</strong> (epoch {state.epoch})
      </p>
      {blocked ? (
        <p className="muted">
          Browser execution is blocked while the profile is not browser-owned.
        </p>
      ) : null}
      <button
        type="button"
        disabled={state.owner === 'browser'}
        onClick={() => {
          void acquire('browser')
            .then(setState)
            .catch(() => setError('Acquire denied (409)'));
        }}
      >
        Acquire as browser
      </button>
      <button
        type="button"
        disabled={state.owner !== 'browser'}
        onClick={() => {
          void release()
            .then(setState)
            .catch(() => setError('Release denied (409)'));
        }}
      >
        Release
      </button>
    </section>
  );
}
