import { api } from '../../api/client.js';
import type { NativeProject, NativeSession } from '../../api/native-types.js';
import type { WorkspacePort } from './workspace-port.js';

/**
 * Live workspace port (04.9e5b): native sessions from
 * GET /v1/native-sessions, grouped by projectScope. Session
 * ids exposed here are opaque Argus refs — never native
 * session ids or file paths.
 */
export function createApiWorkspacePort(): WorkspacePort {
  const projectIdFor = (scope: string | null): string => scope ?? 'workspace';
  return {
    async listProjects() {
      const page = await api.nativeSessions();
      const byScope = new Map<string, NativeProject>();
      for (const session of page.items) {
        const id = projectIdFor(session.projectScope);
        const existing = byScope.get(id);
        if (existing) {
          existing.sessionCount += 1;
          if (existing.lastActiveAt === null || session.updatedAt > existing.lastActiveAt)
            existing.lastActiveAt = session.updatedAt;
        } else {
          byScope.set(id, {
            id,
            name: id === 'workspace' ? 'Workspace' : id,
            label: id,
            sessionCount: 1,
            lastActiveAt: session.updatedAt,
          });
        }
      }
      return [...byScope.values()];
    },
    async listSessions(projectId: string) {
      const page = await api.nativeSessions();
      const sessions: NativeSession[] = page.items
        .filter((session) => projectIdFor(session.projectScope) === projectId)
        .map((session) => ({
          id: session.ref,
          projectId,
          title: session.title ?? session.ref.slice(0, 8),
          status: session.busy ? 'busy' : 'idle',
          modelId: null,
          messageCount: session.messageCount ?? 0,
          branch: null,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
        }));
      return sessions;
    },
    async getProjectStatus() {
      const status = await api.runnerStatus();
      return status.connected ? 'available' : 'unavailable';
    },
  };
}
