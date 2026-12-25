import type { FormEvent } from 'react';

/**
 * Multiline composer (task 01.3, presentational). Controlled draft;
 * Send submits, Stop aborts an in-flight mock stream. Enter sends,
 * Shift+Enter inserts a newline. The parent owns the draft so a
 * failed send retains it.
 */
export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  sending,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  sending: boolean;
  disabled?: boolean;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (sending || disabled || value.trim() === '') return;
    onSend();
  };
  return (
    <form className="composer" onSubmit={submit}>
      <label className="composer-label" htmlFor="composer-input">
        Message
      </label>
      <textarea
        id="composer-input"
        className="composer-input"
        value={value}
        disabled={disabled}
        rows={4}
        placeholder="Write a message… (Enter to send, Shift+Enter for a new line)"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            submit(event);
          }
        }}
      />
      <div className="composer-actions">
        {sending ? (
          <button type="button" className="btn btn-small" onClick={onStop}>
            Stop
          </button>
        ) : (
          <button
            type="submit"
            className="btn btn-small"
            disabled={disabled || value.trim() === ''}
          >
            Send
          </button>
        )}
      </div>
    </form>
  );
}
