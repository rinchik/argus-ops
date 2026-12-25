import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { NativeProject, NativeSession } from '../../api/native-types.js';
import { createMockWorkspacePort, type WorkspacePort } from './workspace-port.js';

/**
 * Session/project sidebar (task 01.2, presentational only).
 * Data comes from an injected WorkspacePort — the mock port in
 * this phase. Sessions navigate to the existing /chat route;
 * no live session actions are claimed.
 */
export function Sidebar({ port = createMockWorkspacePort() }: { port?: WorkspacePort }) {
  const [projects, setProjects] = useState<NativeProject[]>([]);
  const [sessions, setSessions] = useState<NativeSession[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const selectedFromRoute =
    location.state && typeof location.state === 'object' && 'sessionId' in location.state
      ? (location.state as { sessionId: unknown }).sessionId
      : undefined;

  useEffect(() => {
    let cancelled = false;
    port
      .listProjects()
      .then((all) => {
        if (cancelled) return;
        setProjects(all);
        const first = all[0];
        if (first) {
          void port.listSessions(first.id).then((found) => {
            if (!cancelled) setSessions(found);
          });
        }
      })
      .catch(() => {
        if (!cancelled) setProjects([]);
      });
    return () => {
      cancelled = true;
    };
  }, [port]);

  const onSelectSession = (session: NativeSession) => {
    setSelectedId(session.id);
    void navigate('/chat', { state: { sessionId: session.id } });
  };

  return (
    <div className="workspace">
      <h2 className="workspace-heading">Workspace</h2>
      <ul className="project-list">
        {projects.map((project) => (
          <li key={project.id} className="project-item">
            <span className="project-name">{project.name}</span>
            <span className="muted project-meta">
              {project.sessionCount} sessions · {project.label}
            </span>
          </li>
        ))}
      </ul>
      <h3 className="workspace-heading">Sessions</h3>
      {sessions.length === 0 ? (
        <p className="muted">No sessions in mock data.</p>
      ) : (
        <ul className="session-list">
          {sessions.map((session) => (
            <li key={session.id}>
              <button
                type="button"
                className={`session-item${selectedId === session.id ? ' selected' : ''}${
                  selectedFromRoute === session.id ? ' selected' : ''
                }`}
                aria-current={selectedId === session.id ? 'true' : undefined}
                onClick={() => onSelectSession(session)}
              >
                <span className="session-title">{session.title}</span>
                <span className="muted session-meta">
                  {session.status} · {session.messageCount} messages
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
