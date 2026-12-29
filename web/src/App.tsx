import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './pi-web/components/AppShell.js';
import { I18nProvider } from './pi-web/hooks/useI18n.js';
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
import { EmptyState } from './components/ui.js';

/**
 * Argus Ops 2.0 entry. Chat is the home screen (upstream Pi Web
 * shell, no login: loopback binding is the access control).
 * Operations pages keep their routes under the legacy layout,
 * scoped by .argus-ops, reachable from the shell.
 */
function OperationsLayout() {
  return (
    <div className="argus-ops">
      <Layout workspacePort={createApiWorkspacePort()} />
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <I18nProvider>
        <Routes>
          <Route index element={<AppShell />} />
          <Route path="chat" element={<AppShell />} />
          <Route element={<OperationsLayout />}>
            <Route path="overview" element={<Overview />} />
            <Route path="tasks" element={<Tasks />} />
            <Route path="tasks/:id" element={<TaskDetail />} />
            <Route path="conversations" element={<Conversations />} />
            <Route path="conversations/:id" element={<ConversationDetail />} />
            <Route path="executions" element={<Executions />} />
            <Route path="executions/:id" element={<ExecutionDetail />} />
            <Route path="audit" element={<Audit />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="resources" element={<Resources />} />
            <Route path="native" element={<Overview />} />
          </Route>
          <Route
            path="*"
            element={<EmptyState title="Page not found.">Use the sidebar to navigate.</EmptyState>}
          />
        </Routes>
      </I18nProvider>
    </BrowserRouter>
  );
}
