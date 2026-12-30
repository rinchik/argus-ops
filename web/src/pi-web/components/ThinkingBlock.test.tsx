import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../hooks/useI18n';
import type { ThinkingContent } from '../lib/types';
import { ThinkingBlock } from './MessageView';

const LONG_THINKING = [
  'First line is deliberately long and must wrap instead of clipping: alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega.',
  '',
  'Second paragraph with a distinct tail marker THINKING_TAIL_MARKER.',
].join('\n');

function renderBlock(block: ThinkingContent) {
  return render(
    <I18nProvider>
      <ThinkingBlock block={block} blockIndex={0} />
    </I18nProvider>,
  );
}

beforeEach(() => window.localStorage.clear());
afterEach(() => cleanup());

describe('ThinkingBlock', () => {
  it('shows full multiline thinking by default when no preference is stored', () => {
    renderBlock({ type: 'thinking', thinking: LONG_THINKING });
    const container = document.querySelector('[data-thinking-block]');
    expect(container?.getAttribute('data-expanded')).toBe('true');
    expect(screen.getByText(/First line is deliberately long/)).toBeInTheDocument();
    expect(screen.getByText(/THINKING_TAIL_MARKER/)).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Thinking' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps thinking readable when the block content grows (burst / delayed delivery)', () => {
    const { rerender } = render(
      <I18nProvider>
        <ThinkingBlock block={{ type: 'thinking', thinking: 'First line only' }} blockIndex={0} />
      </I18nProvider>,
    );
    expect(screen.getByText('First line only')).toBeInTheDocument();
    rerender(
      <I18nProvider>
        <ThinkingBlock block={{ type: 'thinking', thinking: LONG_THINKING }} blockIndex={0} />
      </I18nProvider>,
    );
    expect(screen.getByText(/THINKING_TAIL_MARKER/)).toBeInTheDocument();
    expect(document.querySelector('[data-thinking-block]')?.getAttribute('data-expanded')).toBe(
      'true',
    );
  });

  it('honours an explicit hide preference without leaking a preview', () => {
    window.localStorage.setItem('pi-thinking-expanded', 'false');
    renderBlock({ type: 'thinking', thinking: LONG_THINKING });
    expect(document.querySelector('[data-thinking-block]')?.getAttribute('data-expanded')).toBe(
      'false',
    );
    expect(screen.queryByText(/First line is deliberately long/)).not.toBeInTheDocument();
    expect(screen.queryByText(/THINKING_TAIL_MARKER/)).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Thinking' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // Manual per-block toggle reveals the full text.
    fireEvent.click(toggle);
    expect(screen.getByText(/THINKING_TAIL_MARKER/)).toBeInTheDocument();
  });

  it('manual collapse survives an incoming content update', () => {
    const { rerender } = render(
      <I18nProvider>
        <ThinkingBlock block={{ type: 'thinking', thinking: LONG_THINKING }} blockIndex={0} />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Thinking' }));
    expect(document.querySelector('[data-thinking-block]')?.getAttribute('data-expanded')).toBe(
      'false',
    );
    rerender(
      <I18nProvider>
        <ThinkingBlock
          block={{ type: 'thinking', thinking: `${LONG_THINKING}\nExtra line.` }}
          blockIndex={0}
        />
      </I18nProvider>,
    );
    expect(document.querySelector('[data-thinking-block]')?.getAttribute('data-expanded')).toBe(
      'false',
    );
    expect(screen.queryByText(/THINKING_TAIL_MARKER/)).not.toBeInTheDocument();
  });

  it('global preference change affects already-mounted blocks', () => {
    window.localStorage.setItem('pi-thinking-expanded', 'false');
    renderBlock({ type: 'thinking', thinking: LONG_THINKING });
    expect(document.querySelector('[data-thinking-block]')?.getAttribute('data-expanded')).toBe(
      'false',
    );
    window.localStorage.setItem('pi-thinking-expanded', 'true');
    fireEvent(window, new Event('pi-thinking-expanded-changed'));
    expect(document.querySelector('[data-thinking-block]')?.getAttribute('data-expanded')).toBe(
      'true',
    );
    expect(screen.getByText(/THINKING_TAIL_MARKER/)).toBeInTheDocument();
  });
});
