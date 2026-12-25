import type {
  NativeMessage,
  NativeModel,
  NativeResource,
  NativeSession,
  NativeTool,
  StreamEvent,
  StreamState,
} from '../../api/native-types.js';

/**
 * Chat port for the 2.0 frontend (task 01.1).
 *
 * Components talk only to this interface. The mock implementation
 * below serves deterministic synthetic data and never touches the
 * network, a host API, or upstream code. A live bridge client
 * (phases 3–5) implements the same shape.
 */
export interface ChatPort {
  listSessions(projectId?: string): Promise<NativeSession[]>;
  listMessages(sessionId: string): Promise<NativeMessage[]>;
  listModels(): Promise<NativeModel[]>;
  listResources(): Promise<NativeResource[]>;
  listTools(): Promise<NativeTool[]>;
  getStreamState(): StreamState;
  /** Delivers synthetic stream events; returns an unsubscribe function. */
  subscribe(listener: (event: StreamEvent) => void): () => void;
  /** Mock-only: emit one synthetic stream sequence for a session. */
  emitSyntheticStream(sessionId: string): void;
}

export interface MockChatFixture {
  sessions: NativeSession[];
  messages: Record<string, NativeMessage[]>;
  models: NativeModel[];
  resources: NativeResource[];
  tools: NativeTool[];
}

export function defaultMockChatFixture(): MockChatFixture {
  return {
    sessions: [
      {
        id: 'session-synthetic-1',
        projectId: 'project-synthetic-1',
        title: 'Synthetic session one',
        status: 'idle',
        modelId: 'fake-local/fake-model-1',
        messageCount: 2,
        branch: 'main',
        createdAt: '2026-12-25T00:00:00.000Z',
        updatedAt: '2026-12-25T00:01:00.000Z',
      },
      {
        id: 'session-synthetic-2',
        projectId: 'project-synthetic-1',
        title: 'Synthetic session two (unavailable)',
        status: 'unavailable',
        modelId: null,
        messageCount: 0,
        branch: null,
        createdAt: '2026-12-25T00:02:00.000Z',
        updatedAt: '2026-12-25T00:02:00.000Z',
      },
    ],
    messages: {
      'session-synthetic-1': [
        {
          id: 'msg-synthetic-1',
          sessionId: 'session-synthetic-1',
          role: 'user',
          text: 'Hello from a synthetic fixture.',
          toolCalls: [],
          createdAt: '2026-12-25T00:00:30.000Z',
        },
        {
          id: 'msg-synthetic-2',
          sessionId: 'session-synthetic-1',
          role: 'assistant',
          text: 'Synthetic reply.',
          toolCalls: [{ id: 'tool-synthetic-1', name: 'read', status: 'completed' }],
          createdAt: '2026-12-25T00:01:00.000Z',
        },
      ],
    },
    models: [
      {
        id: 'fake-local/fake-model-1',
        provider: 'fake-local',
        name: 'Fake Model 1',
        localOnly: true,
        contextWindow: 128000,
        available: true,
      },
      {
        id: 'fake-local/fake-model-2',
        provider: 'fake-local',
        name: 'Fake Model 2',
        localOnly: true,
        contextWindow: null,
        available: false,
      },
    ],
    resources: [
      {
        id: 'resource-synthetic-1',
        kind: 'skill',
        name: 'synthetic-skill',
        description: 'Synthetic skill fixture.',
        available: true,
        unavailableReason: null,
      },
      {
        id: 'resource-synthetic-2',
        kind: 'extension',
        name: 'synthetic-extension',
        description: 'Synthetic extension fixture.',
        available: false,
        unavailableReason: 'Unavailable in mock mode.',
      },
    ],
    tools: [
      { id: 'tool-read', name: 'read', description: 'Read a file.', enabled: true },
      { id: 'tool-bash', name: 'bash', description: 'Run a command.', enabled: false },
    ],
  };
}

export function createMockChatPort(fixture: MockChatFixture = defaultMockChatFixture()): ChatPort {
  const listeners = new Set<(event: StreamEvent) => void>();
  let state: StreamState = { phase: 'idle' };
  const emit = (event: StreamEvent): void => {
    for (const listener of listeners) listener(event);
  };
  return {
    listSessions(projectId) {
      return Promise.resolve(
        fixture.sessions.filter((s) => projectId === undefined || s.projectId === projectId),
      );
    },
    listMessages(sessionId) {
      return Promise.resolve(fixture.messages[sessionId] ?? []);
    },
    listModels() {
      return Promise.resolve(fixture.models);
    },
    listResources() {
      return Promise.resolve(fixture.resources);
    },
    listTools() {
      return Promise.resolve(fixture.tools);
    },
    getStreamState() {
      return state;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emitSyntheticStream(sessionId) {
      state = { phase: 'streaming', sessionId };
      emit({ type: 'start', sessionId });
      emit({ type: 'delta', sessionId, text: 'Synthetic stream text.' });
      emit({ type: 'done', sessionId });
      state = { phase: 'idle' };
    },
  };
}
