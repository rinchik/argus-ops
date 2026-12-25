import { describe, expect, it, vi } from 'vitest';
import type { NativeClient } from '../../api/client.js';
import { createMockChatPort } from './chat-port.js';
import { createMockWorkspacePort } from '../workspace/workspace-port.js';

describe('01.1 mock chat port contract', () => {
  it('returns synthetic sessions, filtered by project', async () => {
    const port = createMockChatPort();
    const all = await port.listSessions();
    expect(all).toHaveLength(2);
    expect(all[0]?.id).toBe('session-synthetic-1');
    const filtered = await port.listSessions('project-synthetic-1');
    expect(filtered).toHaveLength(2);
    expect(await port.listSessions('unknown-project')).toEqual([]);
  });

  it('returns messages only for known sessions and empty lists otherwise', async () => {
    const port = createMockChatPort();
    const messages = await port.listMessages('session-synthetic-1');
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[1]?.toolCalls[0]?.name).toBe('read');
    expect(await port.listMessages('missing')).toEqual([]);
  });

  it('marks unavailable models and resources explicitly', async () => {
    const port = createMockChatPort();
    const models = await port.listModels();
    expect(models.find((m) => !m.available)?.id).toBe('fake-local/fake-model-2');
    expect(models.every((m) => m.localOnly)).toBe(true);
    const resources = await port.listResources();
    expect(resources.find((r) => !r.available)?.unavailableReason).toBe(
      'Unavailable in mock mode.',
    );
    expect(await port.listTools()).toHaveLength(2);
  });

  it('emits a synthetic start/delta/done stream and returns to idle', () => {
    const port = createMockChatPort();
    const events: string[] = [];
    const unsubscribe = port.subscribe((event) => events.push(event.type));
    port.emitSyntheticStream('session-synthetic-1');
    expect(events).toEqual(['start', 'delta', 'done']);
    expect(port.getStreamState()).toEqual({ phase: 'idle' });
    unsubscribe();
    port.emitSyntheticStream('session-synthetic-1');
    expect(events).toEqual(['start', 'delta', 'done']);
  });

  it('never touches the network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const port = createMockChatPort();
    await Promise.all([
      port.listSessions(),
      port.listMessages('session-synthetic-1'),
      port.listModels(),
      port.listResources(),
      port.listTools(),
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('satisfies the NativeClient contract shape', async () => {
    const chat = createMockChatPort();
    const workspace = createMockWorkspacePort();
    const client: NativeClient = {
      listProjects: () => workspace.listProjects(),
      listSessions: (projectId) =>
        projectId === undefined
          ? chat.listSessions()
          : Promise.all([workspace.listSessions(projectId)]).then((parts) => parts.flat()),
      listMessages: (sessionId) => chat.listMessages(sessionId),
      listModels: () => chat.listModels(),
      listResources: () => chat.listResources(),
      listTools: () => chat.listTools(),
    };
    expect((await client.listProjects())[0]?.id).toBe('project-synthetic-1');
    expect(await client.listSessions('unknown')).toEqual([]);
  });
});

describe('01.1 mock workspace port contract', () => {
  it('lists one synthetic project and reports unknown projects unavailable', async () => {
    const port = createMockWorkspacePort();
    expect((await port.listProjects())[0]?.sessionCount).toBe(2);
    expect(await port.getProjectStatus('project-synthetic-1')).toBe('available');
    expect(await port.getProjectStatus('unknown')).toBe('unavailable');
    expect(await port.listSessions('unknown')).toEqual([]);
  });
});
