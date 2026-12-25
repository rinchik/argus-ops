import { useState } from 'react';

/**
 * Owner settings panel (task 06.5). Delegates model and
 * resource changes to named, approved API actions — no
 * free-text installer or shell input exists here.
 */
export function SettingsPanel({
  models,
  resources,
  onAction,
}: {
  models: readonly string[];
  resources: readonly { name: string; enabled: boolean }[];
  onAction: (action: string, detail: string) => Promise<void>;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const run = async (action: string, detail: string): Promise<void> => {
    try {
      await onAction(action, detail);
      setStatus(`${action} accepted: ${detail}`);
    } catch {
      setStatus(`${action} denied`);
    }
  };
  return (
    <section className="settings-panel">
      <h2>Owner settings</h2>
      {models.map((model) => (
        <button key={model} type="button" onClick={() => void run('set-default-model', model)}>
          Use model {model}
        </button>
      ))}
      {resources.map((resource) => (
        <button
          key={resource.name}
          type="button"
          onClick={() =>
            void run('toggle-resource', `${resource.name}:${resource.enabled ? 'off' : 'on'}`)
          }
        >
          {resource.enabled ? 'Disable' : 'Enable'} {resource.name}
        </button>
      ))}
      <button type="button" onClick={() => void run('reload-resources', 'all')}>
        Reload resources
      </button>
      {status ? <p className="muted">{status}</p> : null}
    </section>
  );
}
