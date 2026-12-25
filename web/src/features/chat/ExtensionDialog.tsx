import type { FormEvent } from 'react';

export interface ExtensionDialogView {
  readonly id: string;
  readonly kind: 'select' | 'confirm' | 'input' | 'notify' | 'status' | 'widget' | 'authorization';
  readonly title: string;
  readonly options?: readonly string[];
}

/**
 * Extension dialog surface (task 05.7). Renders only
 * sanitized text and buttons; authorization dialogs are
 * flagged and must use the approval flow, never this form.
 */
export function ExtensionDialog({
  dialog,
  onAnswer,
}: {
  dialog: ExtensionDialogView;
  onAnswer: (dialogId: string, answer: unknown) => void;
}) {
  if (dialog.kind === 'authorization') {
    return (
      <section className="extension-dialog extension-dialog-authorization">
        <h3>{dialog.title}</h3>
        <p>Authorization requires the approval flow.</p>
      </section>
    );
  }
  if (dialog.kind === 'notify' || dialog.kind === 'status' || dialog.kind === 'widget') {
    return (
      <section className="extension-dialog">
        <h3>{dialog.title}</h3>
      </section>
    );
  }
  if (dialog.kind === 'select') {
    return (
      <section className="extension-dialog">
        <h3>{dialog.title}</h3>
        {dialog.options?.map((option) => (
          <button key={option} type="button" onClick={() => onAnswer(dialog.id, option)}>
            {option}
          </button>
        ))}
      </section>
    );
  }
  if (dialog.kind === 'confirm') {
    return (
      <section className="extension-dialog">
        <h3>{dialog.title}</h3>
        <button type="button" onClick={() => onAnswer(dialog.id, true)}>
          Confirm
        </button>
        <button type="button" onClick={() => onAnswer(dialog.id, false)}>
          Cancel
        </button>
      </section>
    );
  }
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('value');
    onAnswer(dialog.id, typeof value === 'string' ? value : '');
  };
  return (
    <section className="extension-dialog">
      <h3>{dialog.title}</h3>
      <form onSubmit={submit}>
        <input name="value" aria-label="Input value" />
        <button type="submit">Submit</button>
      </form>
    </section>
  );
}
