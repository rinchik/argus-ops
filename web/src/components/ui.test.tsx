import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EmptyState, ErrorState, Loading, StatusBadge } from './ui.js';
import { ApiError } from '../api/client.js';

describe('ui states', () => {
  it('renders empty, loading and error states distinctly', () => {
    const { unmount } = render(<EmptyState title="Nothing here.">Details.</EmptyState>);
    expect(screen.getByText('Nothing here.')).toBeInTheDocument();
    unmount();
    render(<Loading label="Working…" />);
    expect(screen.getByText('Working…')).toBeInTheDocument();
  });

  it('explains token-required errors without offering a login', () => {
    render(
      <ErrorState error={new ApiError(401, 'unauthorized', 'missing or invalid bearer token')} />,
    );
    expect(screen.getByText(/no login/i)).toBeInTheDocument();
  });

  it('labels task statuses accessibly', () => {
    render(<StatusBadge status="failed" />);
    expect(screen.getByTestId('status-badge')).toHaveTextContent('failed');
  });
});
