import type { ZodType } from 'zod';
import { RunnerRequestSchema, RunnerResponseSchema, RunEventSchema } from './envelope.js';
import { envelopeExceedsLimit } from './limits.js';

/**
 * Parse helpers (task 03.1). Oversized payloads are rejected on
 * byte length before JSON parsing; every parse is strict
 * (unknown fields rejected) so a future protocol change cannot
 * smuggle unreviewed fields past consumers. Discriminated unions
 * have no .strict() in Zod 3, so unknown keys are checked against
 * per-discriminator allowlists.
 */
const BASE_REQUEST_KEYS = ['protocolVersion', 'kind', 'id', 'epoch'];
const BASE_RESPONSE_KEYS = ['protocolVersion', 'kind', 'id', 'epoch'];
const BASE_EVENT_KEYS = ['protocolVersion', 'kind', 'runId', 'cursor', 'epoch'];
const ALLOWED_KEYS: Record<string, ReadonlySet<string>> = {
  register: new Set([...BASE_REQUEST_KEYS, 'op', 'workerId', 'version', 'capabilities']),
  discover: new Set([...BASE_REQUEST_KEYS, 'op', 'projectId']),
  submit: new Set([
    ...BASE_REQUEST_KEYS,
    'op',
    'sessionId',
    'prompt',
    'modelId',
    'provider',
    'thinkingLevel',
    'images',
  ]),
  abort: new Set([...BASE_REQUEST_KEYS, 'op', 'runId']),
  events: new Set([...BASE_REQUEST_KEYS, 'op', 'runId', 'afterCursor']),
  'run.started': new Set([...BASE_EVENT_KEYS, 'type', 'sessionId']),
  'run.delta': new Set([...BASE_EVENT_KEYS, 'type', 'text']),
  'run.tool': new Set([...BASE_EVENT_KEYS, 'type', 'toolCallId', 'name', 'status']),
  'run.done': new Set([...BASE_EVENT_KEYS, 'type', 'digest']),
  'run.message_start': new Set([...BASE_EVENT_KEYS, 'type']),
  'run.message_end': new Set([...BASE_EVENT_KEYS, 'type']),
  'run.error': new Set([...BASE_EVENT_KEYS, 'type', 'code', 'message']),
  session_history: new Set([...BASE_REQUEST_KEYS, 'op', 'sessionId', 'limit', 'before']),
  generate_title: new Set([...BASE_REQUEST_KEYS, 'op', 'sessionId', 'modelId']),
};
// Response keys share operation names with requests plus response fields.
const RESPONSE_EXTRA: Record<string, string[]> = {
  register: ['accepted', 'workerId'],
  discover: ['sessions', 'archivedIds'],
  submit: ['runId', 'sessionId'],
  abort: ['runId', 'aborted'],
  events: ['runId', 'events', 'nextCursor'],
  session_history: ['sessionId', 'cwd', 'leafId', 'entries', 'hasMore'],
  generate_title: ['title'],
};
for (const [op, extra] of Object.entries(RESPONSE_EXTRA)) {
  ALLOWED_KEYS[`response:${op}`] = new Set([...BASE_RESPONSE_KEYS, 'op', ...extra]);
}

function hasUnknownKeys(value: unknown, discriminator: string): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return true;
  const allowed = ALLOWED_KEYS[discriminator];
  if (!allowed) return true;
  return Object.keys(value).some((key) => !allowed.has(key));
}

function strictParse<T>(
  schema: ZodType<T>,
  text: string,
  discriminatorOf: (value: unknown) => string | undefined,
): T {
  if (envelopeExceedsLimit(text)) {
    throw new Error('envelope exceeds size limit');
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('envelope is not valid JSON');
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(
      `envelope failed validation: ${result.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
  const discriminator = discriminatorOf(value);
  if (!discriminator || hasUnknownKeys(value, discriminator)) {
    throw new Error('envelope failed validation: unknown fields');
  }
  return result.data;
}

export function parseRequest(text: string) {
  return strictParse(RunnerRequestSchema, text, (v) =>
    typeof v === 'object' && v !== null && 'op' in v ? String(v.op) : undefined,
  );
}

export function parseResponse(text: string) {
  return strictParse(RunnerResponseSchema, text, (v) =>
    typeof v === 'object' && v !== null && 'op' in v ? `response:${String(v.op)}` : undefined,
  );
}

export function parseEvent(text: string) {
  return strictParse(RunEventSchema, text, (v) =>
    typeof v === 'object' && v !== null && 'type' in v ? String(v.type) : undefined,
  );
}

/** A cursor must strictly advance; duplicates and regressions are invalid. */
export function isCursorAfter(previous: number, next: number): boolean {
  return Number.isInteger(next) && next > previous;
}

/** Epochs are compared exactly; a stale epoch is never accepted. */
export function isCurrentEpoch(epoch: number, currentEpoch: number): boolean {
  return epoch === currentEpoch;
}
