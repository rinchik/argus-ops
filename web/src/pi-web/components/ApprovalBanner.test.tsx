import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApprovalBanner } from './ApprovalBanner.js';
import type { PendingApproval } from '@/argus-api';

const approval: PendingApproval = {
  id: 'appr-1',
  task_id: null,
  action: 'bash',
  status: 'pending',
  details: JSON.stringify({ tool: 'bash', args: { command: 'touch /tmp/synthetic-marker' } }),
  requested_at: '2026-12-30T21:00:00.000Z',
  expires_at: '2026-12-30T21:02:00.000Z',
  run_id: 'run-1',
};

describe('ApprovalBanner', () => {
  it('shows the exact action and calls decide on Approve/Deny', () => {
    const onDecide = vi.fn();
    render(<ApprovalBanner approval={approval} onDecide={onDecide} />);
    expect(screen.getByText(/Approval required — bash/)).toBeInTheDocument();
    expect(screen.getByText('touch /tmp/synthetic-marker')).toBeInTheDocument();
    screen.getByRole('button', { name: 'Approve once' }).click();
    expect(onDecide).toHaveBeenCalledWith('appr-1', 'approved');
    screen.getByRole('button', { name: 'Deny' }).click();
    expect(onDecide).toHaveBeenCalledWith('appr-1', 'denied');
  });

  it('truncates oversized non-command args', () => {
    const big: PendingApproval = {
      ...approval,
      id: 'appr-2',
      details: JSON.stringify({ tool: 'edit', args: { content: 'x'.repeat(400) } }),
    };
    render(<ApprovalBanner approval={big} onDecide={vi.fn()} />);
    const summary = screen.getByText(/…$/);
    expect(summary.textContent!.length).toBeLessThanOrEqual(241);
    expect(summary.textContent).toContain('"content"');
  });

  it('surfaces a failed decision inline and keeps the banner actionable', async () => {
    const onDecide = vi.fn().mockRejectedValueOnce(new Error('HTTP 410'));
    const { container } = render(<ApprovalBanner approval={approval} onDecide={onDecide} />);
    const button = container.querySelector<HTMLButtonElement>('button');
    button?.click();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Decision failed/);
    expect(button).not.toBeDisabled();
  });
});
