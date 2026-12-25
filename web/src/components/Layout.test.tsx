import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { Layout } from './Layout.js';

afterEach(() => cleanup());

let capturedNavigate: ReturnType<typeof useNavigate> | null = null;
function Probe() {
  capturedNavigate = useNavigate();
  return null;
}

function renderLayout(initialPath = '/') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route element={<Layout />}>
          <Route
            index
            element={
              <>
                <Probe />
                <div>Overview page</div>
              </>
            }
          />
          <Route
            path="chat"
            element={
              <>
                <Probe />
                <div>Chat page</div>
              </>
            }
          />
          <Route
            path="analytics"
            element={
              <>
                <Probe />
                <div>Analytics page</div>
              </>
            }
          />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('01.2 shell and sidebar', () => {
  it('renders primary navigation and the active route', async () => {
    renderLayout('/');
    expect(screen.getByText('Overview page')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chat' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Analytics' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Synthetic Project')).toBeInTheDocument());
  });

  it('selects a mock session and navigates to chat', async () => {
    renderLayout('/');
    const session = await screen.findByRole('button', { name: /Synthetic session one/ });
    fireEvent.click(session);
    expect(await screen.findByText('Chat page')).toBeInTheDocument();
    expect(session).toHaveAttribute('aria-current', 'true');
  });

  it('supports back navigation to the previous route', async () => {
    renderLayout('/');
    fireEvent.click(screen.getByRole('link', { name: 'Analytics' }));
    expect(await screen.findByText('Analytics page')).toBeInTheDocument();
    capturedNavigate?.(-1);
    await waitFor(() => expect(screen.getByText('Overview page')).toBeInTheDocument());
  });

  it('toggles tool and file panels', () => {
    renderLayout('/');
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
    expect(screen.getByLabelText('Tools panel')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    expect(screen.getByLabelText('Files panel')).toBeInTheDocument();
  });

  it('opens the off-canvas navigation with the toggle (narrow viewport)', () => {
    renderLayout('/');
    const toggle = screen.getByRole('button', { name: 'Open navigation' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });
});
