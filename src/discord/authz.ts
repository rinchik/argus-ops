import type { AuthorizationResult } from '../core/types.js';

/**
 * Fail-closed Discord authorization.
 *
 * A message is accepted only when its guild, channel, AND author all appear
 * in their respective allowlists. An empty allowlist denies everything. The
 * wildcard "*" may be used per dimension by deliberate operator choice.
 * Messages from bots are always rejected (loop prevention).
 */

export interface Allowlists {
  readonly guildIds: readonly string[];
  readonly channelIds: readonly string[];
  readonly userIds: readonly string[];
}

export interface MessageIdentity {
  readonly guildId: string | null;
  readonly channelId: string;
  readonly authorId: string;
  readonly isBot: boolean;
}

function dimensionAllowed(allowlist: readonly string[], value: string | null): boolean {
  if (value === null) return false;
  if (allowlist.includes('*')) return true;
  return allowlist.includes(value);
}

export function authorizeMessage(
  identity: MessageIdentity,
  allowlists: Allowlists,
): AuthorizationResult {
  if (identity.isBot) {
    return { allowed: false, reason: 'messages from bots are ignored' };
  }
  if (!dimensionAllowed(allowlists.guildIds, identity.guildId)) {
    return { allowed: false, reason: 'guild is not allowlisted' };
  }
  if (!dimensionAllowed(allowlists.channelIds, identity.channelId)) {
    return { allowed: false, reason: 'channel is not allowlisted' };
  }
  if (!dimensionAllowed(allowlists.userIds, identity.authorId)) {
    return { allowed: false, reason: 'user is not allowlisted' };
  }
  return { allowed: true };
}
