import { useState } from 'react';
import { validateExtensionConfig } from './extension-config.js';

/**
 * Settings preview (task 01.4). Theme is presentation-only and
 * persisted locally; language/model controls are mock status
 * displays. Extension config edits are validated client-side
 * before any future apply step — nothing is written anywhere.
 */
export function SettingsPanel() {
  const [theme, setTheme] = useState<'dark' | 'light'>(
    () => (localStorage.getItem('argus.theme') as 'dark' | 'light' | null) ?? 'dark',
  );
  const [configText, setConfigText] = useState('{"name": "synthetic-extension", "enabled": true}');
  const [problems, setProblems] = useState<string[]>([]);
  const [validated, setValidated] = useState(false);

  const applyTheme = (next: 'dark' | 'light') => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem('argus.theme', next);
  };

  const validate = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(configText);
    } catch {
      setProblems(['Config is not valid JSON.']);
      setValidated(true);
      return;
    }
    setProblems(validateExtensionConfig(parsed));
    setValidated(true);
  };

  return (
    <section className="settings-panel">
      <h2>Settings (preview)</h2>
      <div>
        <span id="theme-label">Theme</span>
        <button
          type="button"
          aria-labelledby="theme-label"
          aria-pressed={theme === 'light'}
          onClick={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? 'Switch to light' : 'Switch to dark'}
        </button>
      </div>
      <p className="muted">
        Language: English (mock). Model status: see Resources — fake-local/fake-model-1 is
        unavailable in mock mode.
      </p>
      <h3>Extension config</h3>
      <label className="composer-label" htmlFor="extension-config">
        JSON
      </label>
      <textarea
        id="extension-config"
        rows={4}
        value={configText}
        onChange={(event) => setConfigText(event.target.value)}
      />
      <button type="button" onClick={validate}>
        Validate
      </button>
      {validated && problems.length === 0 ? (
        <p>Validation passed.</p>
      ) : validated ? (
        <ul className="error-list">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
