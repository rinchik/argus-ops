import { useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { sessionStatus } from './api/client.js';
import { Layout } from './components/Layout.js';
import { createApiWorkspacePort } from './features/workspace/api-port.js';
import { Overview } from './pages/Overview.js';
import { Tasks } from './pages/Tasks.js';
import { TaskDetail } from './pages/TaskDetail.js';
import { Conversations } from './pages/Conversations.js';
import { ConversationDetail } from './pages/ConversationDetail.js';
import { Executions } from './pages/Executions.js';
import { ExecutionDetail } from './pages/ExecutionDetail.js';
import { Audit } from './pages/Audit.js';
import { Analytics } from './pages/Analytics.js';
import { Resources } from './pages/Resources.js';
import { NativePanels } from './pages/NativePanels.js';
import { Chat } from './pages/Chat.js';
import { Login } from './pages/Login.js';
import { EmptyState } from './components/ui.js';

type AuthGate = 'checking' | 'legacy' | 'login' | 'ready';

export function App() {
  const [gate, setGate] = useState<AuthGate>('checking');
  useEffect(() => {
    let cancelled = false;
    sessionStatus()
      .then((status) => {
        if (cancelled) return;
        setGate(status.mode === 'v2' ? (status.authenticated ? 'ready' : 'login') : 'legacy');
      })
      .catch(() => {
        if (!cancelled) setGate('legacy');
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (gate === 'checking') return <p className="muted">Loading…</p>;
  if (gate === 'login') {
    return (
      <BrowserRouter>
        <Routes>
          <Route path="*" element={<Login />} />
        </Routes>
      </BrowserRouter>
    );
  }
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout workspacePort={createApiWorkspacePort()} />}>
          <Route index element={<Overview />} />
          <Route path="chat" element={<Chat />} />
          <Route path="tasks" element={<Tasks />} />
          <Route path="tasks/:id" element={<TaskDetail />} />
          <Route path="conversations" element={<Conversations />} />
          <Route path="conversations/:id" element={<ConversationDetail />} />
          <Route path="executions" element={<Executions />} />
          <Route path="executions/:id" element={<ExecutionDetail />} />
          <Route path="audit" element={<Audit />} />
          <Route path="analytics" element={<Analytics />} />
          <Route path="resources" element={<Resources />} />
          <Route path="native" element={<NativePanels />} />
          <Route
            path="*"
            element={<EmptyState title="Page not found.">Use the sidebar to navigate.</EmptyState>}
          />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
