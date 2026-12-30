import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProcessDetailsGroup } from './ChatWindow';

const t = (key: string) => key;

afterEach(() => cleanup());

describe('ProcessDetailsGroup', () => {
  it('renders process children expanded by default so settled thinking stays visible', () => {
    render(
      <ProcessDetailsGroup messageCount={1} toolCallCount={0} t={t}>
        <p>THINKING_TAIL_MARKER</p>
      </ProcessDetailsGroup>,
    );
    const toggle = screen.getByRole('button');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('THINKING_TAIL_MARKER')).toBeVisible();
  });

  it('collapses only on an explicit click', () => {
    render(
      <ProcessDetailsGroup messageCount={1} toolCallCount={0} t={t}>
        <p>PROCESS_CHILD</p>
      </ProcessDetailsGroup>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(screen.queryByText('PROCESS_CHILD')).not.toBeInTheDocument();
  });
});
