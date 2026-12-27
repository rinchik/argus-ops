import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { Sidebar } from '../features/workspace/Sidebar.js';
import {
  createMockWorkspacePort,
  type WorkspacePort,
} from '../features/workspace/workspace-port.js';

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/chat', label: 'Chat' },
  { to: '/tasks', label: 'Tasks' },
  { to: '/conversations', label: 'Conversations' },
  { to: '/executions', label: 'Executions' },
  { to: '/audit', label: 'Audit' },
  { to: '/analytics', label: 'Analytics' },
  { to: '/resources', label: 'Resources' },
  { to: '/native', label: 'Native panels' },
];

export type Theme = 'dark' | 'light';

export function getTheme(): Theme {
  try {
    return localStorage.getItem('argus.theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function Layout({
  workspacePort = createMockWorkspacePort(),
}: {
  workspacePort?: WorkspacePort;
} = {}) {
  const [theme, setTheme] = useState<Theme>(() => getTheme());
  const [navOpen, setNavOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('argus.theme', theme);
    } catch {
      /* storage unavailable: theme applies for this session only */
    }
  }, [theme]);

  return (
    <div className="shell">
      <aside className={`sidebar${navOpen ? ' open' : ''}`}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            ◉
          </span>
          <span>
            <strong>Argus Ops</strong>
            <small>Operator console</small>
          </span>
        </div>
        <nav aria-label="Primary">
          <ul className="nav-list">
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                  onClick={() => setNavOpen(false)}
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <Sidebar port={workspacePort} />
        <p className="sidebar-note">Read-only · Local only · No login</p>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <button
            type="button"
            className="btn btn-small nav-toggle"
            aria-label={navOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={navOpen}
            onClick={() => setNavOpen((v) => !v)}
          >
            ☰
          </button>
          <span className="topbar-title">Argus Ops</span>
          <span className="topbar-spacer" />
          <button
            type="button"
            className="btn btn-small"
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen((v) => !v)}
          >
            Tools
          </button>
          <button
            type="button"
            className="btn btn-small"
            aria-expanded={filesOpen}
            onClick={() => setFilesOpen((v) => !v)}
          >
            Files
          </button>
          <span className="muted topbar-hint">Read-only dashboard</span>
          <button
            type="button"
            className="btn btn-small"
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          >
            {theme === 'dark' ? '☀ Light' : '☾ Dark'}
          </button>
        </header>
        {toolsOpen && (
          <section className="workspace-panel" aria-label="Tools panel">
            <h2>Tools</h2>
            <p className="muted">Tool panel preview (mock only).</p>
          </section>
        )}
        {filesOpen && (
          <section className="workspace-panel" aria-label="Files panel">
            <h2>Files</h2>
            <p className="muted">File panel preview (mock only).</p>
          </section>
        )}
        <main className="content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
