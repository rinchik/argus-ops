/**
 * Native Pi view models for the 2.0 frontend port (task 01.1).
 *
 * These are UI-facing shapes only: they describe what the mock ports
 * return today and what a future authenticated /v2 bridge client
 * will return. They deliberately do not reuse the 1.x Task/Conversation
 * API shapes, and they carry no host paths, profile data, or secrets.
 * All fixtures in this phase are synthetic.
 */

export interface NativeProject {
  /** Stable synthetic id, e.g. "project-synthetic-1". */
  id: string;
  name: string;
  /** Display-only relative label; never a host filesystem path. */
  label: string;
  sessionCount: number;
  lastActiveAt: string | null;
}

export type NativeSessionStatus = 'idle' | 'streaming' | 'busy' | 'error' | 'unavailable';

export interface NativeSession {
  id: string;
  projectId: string;
  title: string;
  status: NativeSessionStatus;
  modelId: string | null;
  messageCount: number;
  branch: string | null;
  createdAt: string;
  updatedAt: string;
}

export type NativeMessageRole = 'user' | 'assistant' | 'system' | 'tool';

export interface NativeToolCall {
  id: string;
  name: string;
  status: 'running' | 'completed' | 'failed';
}

export interface NativeMessage {
  id: string;
  sessionId: string;
  role: NativeMessageRole;
  text: string;
  toolCalls: NativeToolCall[];
  createdAt: string;
}

export interface NativeModel {
  id: string;
  provider: string;
  name: string;
  localOnly: boolean;
  contextWindow: number | null;
  available: boolean;
}

export type NativeResourceKind = 'skill' | 'extension' | 'prompt' | 'command' | 'package';

export interface NativeResource {
  id: string;
  kind: NativeResourceKind;
  name: string;
  description: string;
  available: boolean;
  /** Shown when unavailable; never a raw error or host path. */
  unavailableReason: string | null;
  /** SHA-256 fingerprint of the discovered file (05.5), when known. */
  fingerprint?: string | null;
  status?: 'active' | 'disabled' | 'incompatible' | 'unknown';
}

export interface NativeTool {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
}

export type StreamState =
  | { phase: 'idle' }
  | { phase: 'streaming'; sessionId: string }
  | { phase: 'error'; message: string }
  | { phase: 'unavailable'; reason: string };

export type StreamEvent =
  | { type: 'start'; sessionId: string }
  | { type: 'delta'; sessionId: string; text: string }
  | { type: 'done'; sessionId: string }
  | { type: 'error'; sessionId: string; message: string };
