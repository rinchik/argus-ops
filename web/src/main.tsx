import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './pi-web/app/globals.css';
import './pi-web/app/settings.css';
import './styles/app.css';

// Restore the saved theme before first render (replaces the
// former inline bootstrap script, which CSP script hashes
// could not reliably cover).
try {
  const saved = localStorage.getItem('argus.theme');
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
} catch {
  // Storage unavailable: keep the default theme.
}

const container = document.getElementById('root');
if (!container) throw new Error('root element missing');
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
