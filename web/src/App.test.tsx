import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { useI18n } from './pi-web/hooks/useI18n.js';

vi.mock('./pi-web/components/AppShell.js', () => ({
  AppShell: () => <div>shell:{useI18n().t('layout.chat')}</div>,
}));

describe('App', () => {
  it('renders AppShell inside an I18nProvider (no blank screen)', () => {
    render(<App />);
    expect(screen.getByText(/shell:/)).toBeInTheDocument();
  });
});
