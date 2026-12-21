import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout.js';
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
import { Chat } from './pages/Chat.js';
import { EmptyState } from './components/ui.js';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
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
          <Route
            path="*"
            element={<EmptyState title="Page not found.">Use the sidebar to navigate.</EmptyState>}
          />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
