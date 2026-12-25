import { createHmac, randomUUID } from 'node:crypto';
import type { Store } from '../../db/store.js';
import { hashSessionToken, generateSessionToken } from './sessions.js';

export const SESSION_COOKIE = 'argus_session';

/** Parse one named cookie from a Cookie header; undefined when absent. */
export function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

export function sessionCookieHeader(token: string, secure: boolean): string {
  const base = `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax`;
  return secure ? `${base}; Secure` : base;
}

export function clearSessionCookieHeader(secure: boolean): string {
  const base = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  return secure ? `${base}; Secure` : base;
}

/** CSRF token bound to a session id and the server session secret. */
export function csrfTokenFor(sessionSecret: string, sessionId: string): string {
  return createHmac('sha256', sessionSecret).update(`csrf:${sessionId}`).digest('hex');
}

export interface ValidatedSession {
  readonly id: string;
  readonly csrfToken: string;
}

export function validateSession(
  store: Store,
  rawToken: string | undefined,
  sessionSecret: string,
  idleTtlMs: number,
  now = new Date(),
): ValidatedSession | null {
  if (!rawToken) return null;
  const row = store.getBrowserSessionByTokenHash(hashSessionToken(rawToken));
  if (!row || row.revoked_at) return null;
  if (now.getTime() > Date.parse(row.idle_expires_at)) return null;
  if (now.getTime() > Date.parse(row.absolute_expires_at)) return null;
  const idleExpiresAt = new Date(now.getTime() + idleTtlMs).toISOString();
  store.touchBrowserSession(row.id, idleExpiresAt);
  return { id: row.id, csrfToken: csrfTokenFor(sessionSecret, row.id) };
}

export function issueSession(
  store: Store,
  idleTtlMs: number,
  absoluteTtlMs: number,
): { token: string; sessionId: string } {
  const token = generateSessionToken();
  const sessionId = randomUUID();
  const now = Date.now();
  store.createBrowserSession({
    id: sessionId,
    tokenHash: hashSessionToken(token),
    idleExpiresAt: new Date(now + idleTtlMs).toISOString(),
    absoluteExpiresAt: new Date(now + absoluteTtlMs).toISOString(),
  });
  return { token, sessionId };
}
