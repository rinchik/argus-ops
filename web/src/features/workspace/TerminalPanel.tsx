import { useState, type FormEvent } from 'react';

/**
 * Manual terminal panel (task 06.3). Operator-only.
 * Input is sent explicitly; output is rendered as plain
 * text, never as terminal escapes or HTML.
 */
export function TerminalPanel({
  onOpen,
  onInput,
}: {
  onOpen: (cwd: string) => Promise<void>;
  onInput: (data: string) => Promise<void>;
}) {
  const [cwd, setCwd] = useState('');
  const [command, setCommand] = useState('');
  const [status, setStatus] = useState('closed');
  const open = async (): Promise<void> => {
    await onOpen(cwd);
    setStatus('open');
  };
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void onInput(`${command}\n`);
    setCommand('');
  };
  return (
    <section className="terminal-panel">
      <h2>Terminal (manual)</h2>
      <p>Status: {status}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void open();
        }}
      >
        <input
          aria-label="Working directory"
          value={cwd}
          onChange={(e) => setCwd(e.target.value)}
        />
        <button type="submit">Open</button>
      </form>
      <form onSubmit={submit}>
        <input
          aria-label="Terminal command"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
        />
        <button type="submit">Send</button>
      </form>
    </section>
  );
}
