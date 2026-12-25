import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ResourceBrowser } from './ResourceBrowser.js';
import { SettingsPanel } from './SettingsPanel.js';
import { validateExtensionConfig } from './extension-config.js';

afterEach(() => cleanup());

describe('01.4 resource browser', () => {
  it('lists fake resources, models, and tools with unavailable reasons', async () => {
    render(<ResourceBrowser />);
    expect(await screen.findByText('synthetic-skill')).toBeInTheDocument();
    expect(screen.getByText('synthetic-extension')).toBeInTheDocument();
    expect(screen.getByText(/Unavailable: Unavailable in mock mode/)).toBeInTheDocument();
    expect(screen.getByText('fake-local/fake-model-1')).toBeInTheDocument();
    expect(screen.getByText('read')).toBeInTheDocument();
  });

  it('filters resources by kind', async () => {
    render(<ResourceBrowser />);
    await screen.findByText('synthetic-skill');
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'extension' } });
    await waitFor(() => expect(screen.queryByText('synthetic-skill')).toBeNull());
    expect(screen.getByText('synthetic-extension')).toBeInTheDocument();
  });
});

describe('01.4 extension config validation', () => {
  it('accepts a minimal valid config', () => {
    expect(validateExtensionConfig({ name: 'ext', enabled: true })).toEqual([]);
  });

  it('rejects unknown keys, wrong types, and non-objects', () => {
    expect(validateExtensionConfig({ name: 'ext', surprise: 1 })).toContain(
      'Unknown key: surprise.',
    );
    expect(validateExtensionConfig({ name: 'ext', enabled: 'yes' })).toContain(
      'enabled must be a boolean when present.',
    );
    expect(validateExtensionConfig('nope')).toEqual(['Extension config must be an object.']);
    expect(validateExtensionConfig({})).toContain('name must be a non-empty string.');
  });

  it('validates through the settings panel', async () => {
    render(<SettingsPanel />);
    fireEvent.change(screen.getByLabelText('JSON'), {
      target: { value: '{"name": "x", "bogus": 2}' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Validate' }));
    expect(await screen.findByText('Unknown key: bogus.')).toBeInTheDocument();
  });

  it('toggles the local theme preference', () => {
    render(<SettingsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Theme' }));
    expect(localStorage.getItem('argus.theme')).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
