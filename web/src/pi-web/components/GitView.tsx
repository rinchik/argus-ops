import { useCallback, useEffect, useRef, useState } from 'react';
import { nativeGitDiff, nativeGitStatus } from '@/argus-api';
import { argusFetch } from '@/argus-api';
import { useI18n } from '@/hooks/useI18n';

/**
 * Git panel for the right workspace panel. Status/diff/branches
 * come from the worker through /v1/native-git; checkout is a
 * named, approval-gated worker operation.
 */
export function GitView({ cwd }: { cwd: string | null }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [branches, setBranches] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkout, setCheckout] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    if (!cwd) {
      setStatus(null);
      setDiff(null);
      setBranches(null);
      return;
    }
    // Clear prior-repo data up front and ignore stale replies:
    // a failed or superseded load must never present another
    // project's status/diff/branches as current.
    const seq = ++loadSeqRef.current;
    setError(null);
    setStatus(null);
    setDiff(null);
    setBranches(null);
    try {
      const [statusRes, diffRes, branchesRes] = await Promise.all([
        nativeGitStatus(cwd),
        nativeGitDiff(cwd),
        argusFetch<{ branches: string }>(`/v1/native-git/branches?repo=${encodeURIComponent(cwd)}`),
      ]);
      if (loadSeqRef.current !== seq) return;
      setStatus(statusRes.status);
      setDiff(diffRes.diff);
      setBranches(branchesRes.branches);
    } catch (e) {
      if (loadSeqRef.current !== seq) return;
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [cwd]);

  useEffect(() => {
    void load();
  }, [load]);

  const doCheckout = async () => {
    if (!cwd || !checkout.trim()) return;
    setNotice(null);
    try {
      const res = await argusFetch<{ output: string }>('/v1/native-git/checkout', {
        method: 'POST',
        body: JSON.stringify({ repo: cwd, branch: checkout.trim() }),
      });
      setNotice(res.output || t('git.checkoutDone'));
      setCheckout('');
      await load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  };

  if (!cwd) return <div style={{ padding: 16 }}>{t('git.noCwd')}</div>;
  return (
    <div style={{ padding: 16, overflowY: 'auto', height: '100%' }}>
      <h2 style={{ marginTop: 0 }}>Git — {cwd}</h2>
      {error && <p style={{ color: 'var(--error, red)' }}>{error}</p>}
      {notice && <p>{notice}</p>}
      <h3>{t('git.status')}</h3>
      <pre style={{ whiteSpace: 'pre-wrap' }}>{status ?? '…'}</pre>
      <h3>{t('git.branches')}</h3>
      <pre style={{ whiteSpace: 'pre-wrap' }}>{branches ?? '…'}</pre>
      <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
        <input
          value={checkout}
          onChange={(e) => setCheckout(e.target.value)}
          placeholder={t('git.branchName')}
          aria-label={t('git.branchName')}
        />
        <button type="button" onClick={() => void doCheckout()}>
          {t('git.checkout')}
        </button>
        <button type="button" onClick={() => void load()}>
          {t('git.refresh')}
        </button>
      </div>
      <h3>{t('git.diff')}</h3>
      <pre style={{ whiteSpace: 'pre-wrap' }}>{diff || '…'}</pre>
    </div>
  );
}
