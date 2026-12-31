import type { PendingApproval } from '@/argus-api';

/** Bounded, untrusted-safe summary of the exact action awaiting
 *  approval. Bash commands render as the command text; other
 *  tools as truncated JSON. Never expand beyond the card. */
function actionSummary(approval: PendingApproval): string {
  let parsed: { tool?: unknown; args?: Record<string, unknown> } | null = null;
  try {
    parsed = JSON.parse(approval.details ?? '') as {
      tool?: unknown;
      args?: Record<string, unknown>;
    };
  } catch {
    parsed = null;
  }
  if (parsed && typeof parsed.args?.['command'] === 'string') {
    return parsed.args['command'];
  }
  const raw = parsed?.args ? JSON.stringify(parsed.args) : (approval.details ?? approval.action);
  return raw.length > 240 ? `${raw.slice(0, 240)}…` : raw;
}

/** Approval request card shown above the composer while the
 *  worker gate holds a blocked tool call. */
export function ApprovalBanner({
  approval,
  onDecide,
}: {
  approval: PendingApproval;
  onDecide: (id: string, decision: 'approved' | 'denied') => void;
}) {
  const tool =
    (() => {
      try {
        const parsed = JSON.parse(approval.details ?? '') as { tool?: unknown };
        return typeof parsed.tool === 'string' ? parsed.tool : approval.action;
      } catch {
        return approval.action;
      }
    })();
  return (
    <div
      role="alertdialog"
      aria-label={`Approval required for ${tool}`}
      style={{
        margin: '0 12px 8px',
        padding: '10px 12px',
        border: '1px solid var(--border)',
        borderLeft: '3px solid #f59e0b',
        borderRadius: 8,
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 600 }}>
        Approval required — {tool}
        {approval.expires_at
          ? ` · expires ${new Date(approval.expires_at).toLocaleTimeString()}`
          : ''}
      </div>
      <div
        style={{
          fontSize: 12,
          fontFamily: 'monospace',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          maxHeight: 120,
          overflow: 'auto',
        }}
      >
        {actionSummary(approval)}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          onClick={() => onDecide(approval.id, 'approved')}
          style={{
            padding: '6px 14px',
            background: '#16a34a',
            color: '#fff',
            border: 'none',
            borderRadius: 6,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Approve once
        </button>
        <button
          type="button"
          onClick={() => onDecide(approval.id, 'denied')}
          style={{
            padding: '6px 14px',
            background: 'var(--bg)',
            color: 'var(--text)',
            border: '1px solid var(--border)',
            borderRadius: 6,
            cursor: 'pointer',
          }}
        >
          Deny
        </button>
      </div>
    </div>
  );
}
