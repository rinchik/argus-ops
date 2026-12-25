/**
 * Synthetic fixtures for protocol tests (task 03.1). No real
 * sessions, prompts from real use, or profile data.
 */
export const FIXTURE_DIGEST = `sha256:${'a'.repeat(64)}`;

export const validRegisterRequest = {
  protocolVersion: 1,
  kind: 'request',
  id: 'req-1',
  epoch: 7,
  op: 'register',
  workerId: 'worker-synthetic-1',
  version: '0.1.0',
  capabilities: ['submit', 'abort'],
} as const;

export const validSubmitRequest = {
  protocolVersion: 1,
  kind: 'request',
  id: 'req-2',
  epoch: 7,
  op: 'submit',
  sessionId: 'session-synthetic-1',
  prompt: 'Synthetic prompt: hello.',
  modelId: 'fake-local/fake-model-1',
} as const;

export const validSubmitResponse = {
  protocolVersion: 1,
  kind: 'response',
  id: 'req-2',
  epoch: 7,
  op: 'submit',
  runId: 'run-synthetic-1',
  sessionId: 'session-synthetic-1',
} as const;

export const validDeltaEvent = {
  protocolVersion: 1,
  kind: 'event',
  runId: 'run-synthetic-1',
  cursor: 2,
  epoch: 7,
  type: 'run.delta',
  text: 'Synthetic reply text.',
} as const;

export const validDoneEvent = {
  protocolVersion: 1,
  kind: 'event',
  runId: 'run-synthetic-1',
  cursor: 3,
  epoch: 7,
  type: 'run.done',
  digest: FIXTURE_DIGEST,
} as const;
