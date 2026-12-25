import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authHeaders, login, setCsrfToken } from '../api/client.js';
import { Login } from './Login.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setCsrfToken(null);
});

describe('02.2 login view', () => {
  it('logs in through the cookie session API and keeps the CSRF token in memory', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, csrfToken: 'csrf-1' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await login('pw')).toBe(true);
    expect(authHeaders()).toEqual({ 'x-csrf-token': 'csrf-1' });
    expect(localStorage.getItem('argus.apiToken')).toBeNull();
  });

  it('shows an error and stays on the form for bad credentials', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Invalid credentials.')).toBeInTheDocument();
  });
});
