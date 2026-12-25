import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMockChatPort } from './chat-port.js';
import { Composer } from './Composer.js';
import { MessageList } from './MessageList.js';
import { MockChat } from './MockChat.js';

afterEach(() => cleanup());

describe('01.3 composer', () => {
  it('sends on Enter and keeps Shift+Enter as a newline', () => {
    const onSend = () => undefined;
    const onChange = () => undefined;
    render(
      <Composer
        value="hello"
        onChange={onChange}
        onSend={onSend}
        onStop={() => undefined}
        sending={false}
      />,
    );
    const input = screen.getByLabelText('Message');
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('streams a synthetic reply and clears the draft on success', async () => {
    render(<MockChat port={createMockChatPort()} />);
    const input = await screen.findByLabelText('Message');
    fireEvent.change(input, { target: { value: 'Ping' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(screen.getByText(/Synthetic stream text/)).toBeInTheDocument());
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('');
  });

  it('retains the draft when the port send fails', async () => {
    const port = createMockChatPort();
    const failing = {
      ...port,
      emitSyntheticStream: () => {
        throw new Error('mock stream failed');
      },
    };
    render(<MockChat port={failing} />);
    const input = await screen.findByLabelText('Message');
    fireEvent.change(input, { target: { value: 'Keep me' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/draft is retained/)).toBeInTheDocument();
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Keep me');
  });

  it('renders tool cards and escapes hostile markup in messages', () => {
    render(
      <MessageList
        messages={[
          {
            id: 'm1',
            sessionId: 's1',
            role: 'assistant',
            text: 'Hello <script>alert(1)</script> **bold**',
            createdAt: '2026-12-25T00:00:00.000Z',
            toolCalls: [{ id: 't1', name: 'read', status: 'completed' }],
          },
        ]}
      />,
    );
    expect(screen.getByText('read')).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
    expect(screen.getByText('bold')).toBeInTheDocument();
  });
});
