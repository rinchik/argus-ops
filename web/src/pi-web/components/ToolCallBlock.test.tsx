import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../hooks/useI18n';
import type { ToolCallContent, ToolResultMessage } from '../lib/types';
import { ToolCallBlock } from './MessageView';

const block: ToolCallContent = {
  type: 'toolCall',
  toolCallId: 'call-1',
  toolName: 'bash',
  input: { command: 'whoami' },
};

const result: ToolResultMessage = {
  role: 'toolResult',
  toolCallId: 'call-1',
  toolName: 'bash',
  content: [{ type: 'text', text: 'worker\n' }],
};

function renderBlock(result?: ToolResultMessage) {
  return render(
    <I18nProvider>
      <ToolCallBlock block={block} result={result} />
    </I18nProvider>,
  );
}

beforeEach(() => window.localStorage.clear());
afterEach(() => cleanup());

describe('ToolCallBlock bash output (R.16)', () => {
  it('shows real stdout inline without expanding', () => {
    renderBlock(result);
    expect(screen.getByTestId('bash-result-preview')).toHaveTextContent('worker');
    // JSON-ish args stay in the expanded details only.
    expect(screen.queryByText(/"command"/)).not.toBeInTheDocument();
  });

  it('shows a pending state while no result has arrived', () => {
    renderBlock(undefined);
    expect(screen.getByText('running…')).toBeInTheDocument();
    expect(screen.queryByTestId('bash-result-preview')).not.toBeInTheDocument();
  });
});
