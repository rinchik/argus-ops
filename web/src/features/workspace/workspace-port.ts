import type { NativeProject, NativeSession } from '../../api/native-types.js';

/**
 * Workspace port for the 2.0 frontend (task 01.1): projects and the
 * session tree shown in the sidebar. Mock-only in this phase; the
 * live implementation arrives with the bridge (phases 3–5).
 */
export interface WorkspacePort {
  listProjects(): Promise<NativeProject[]>;
  listSessions(projectId: string): Promise<NativeSession[]>;
  getProjectStatus(projectId: string): Promise<'available' | 'unavailable'>;
}

export function createMockWorkspacePort(): WorkspacePort {
  const projects: NativeProject[] = [
    {
      id: 'project-synthetic-1',
      name: 'Synthetic Project',
      label: 'synthetic-project',
      sessionCount: 2,
      lastActiveAt: '2026-12-25T00:02:00.000Z',
    },
  ];
  return {
    listProjects() {
      return Promise.resolve(projects);
    },
    listSessions(projectId) {
      if (projectId !== 'project-synthetic-1') return Promise.resolve([]);
      return Promise.resolve([
        {
          id: 'session-synthetic-1',
          projectId,
          title: 'Synthetic session one',
          status: 'idle',
          modelId: 'fake-local/fake-model-1',
          messageCount: 2,
          branch: 'main',
          createdAt: '2026-12-25T00:00:00.000Z',
          updatedAt: '2026-12-25T00:01:00.000Z',
        },
      ]);
    },
    getProjectStatus(projectId) {
      return Promise.resolve(projectId === 'project-synthetic-1' ? 'available' : 'unavailable');
    },
  };
}
