import { request as httpRequest } from 'node:http';
import { readSessionHistory } from './session-history.js';
import { loadProfileModelCatalog, type ProfileModel } from './profile-models.js';

/**
 * Native session title generation (P.4c). Calls the selected
 * local model directly through the egress proxy with a bounded
 * excerpt of the native session. It never prompts Pi, so no
 * conversation entry, chat-model change, or tool execution
 * occurs; the caller persists the result with set_session_name.
 */

export function boundedSessionExcerpt(sessionDir: string, sessionId: string): string {
  // Titles come from the opening messages of the session,
  // not the newest page of the selected ancestry.
  const history = readSessionHistory(sessionDir, sessionId, {
    limit: 12,
    includeAllBranches: true,
    fromStart: true,
  });
  if (!history) throw new Error('session not found');
  const parts: string[] = [];
  let used = 0;
  for (const entry of history.entries) {
    if (used >= 2000) break;
    const role = entry.role ?? entry.type;
    for (const block of entry.content ?? []) {
      const text = typeof block['text'] === 'string' ? block['text'] : '';
      if (!text) continue;
      const chunk = `${role}: ${text.slice(0, 2000 - used)}`;
      parts.push(chunk);
      used += chunk.length;
      if (used >= 2000) break;
    }
  }
  if (parts.length === 0) throw new Error('session has no messages to title');
  return parts.join('\n');
}

export function validateTitle(raw: string): string {
  const title = raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
  if (!title || title.length > 80) throw new Error('title model returned an invalid title');
  return title;
}

function postViaProxy(
  proxyUrl: string,
  targetUrl: string,
  payload: string,
  timeoutMs = 30_000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const proxy = new URL(proxyUrl);
    const req = httpRequest(
      {
        host: proxy.hostname,
        port: proxy.port ? Number(proxy.port) : 3128,
        path: targetUrl,
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 64 * 1024) {
            req.destroy(new Error('title response too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            reject(new Error(`title model request failed (${res.statusCode ?? 'unknown'})`));
            return;
          }
          resolve(Buffer.concat(chunks).toString('utf8'));
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('title model request timed out')));
    req.on('error', reject);
    req.end(payload);
  });
}

export async function generateSessionTitle(input: {
  agentDir: string;
  sessionDir: string;
  sessionId: string;
  model: string;
  allowedEndpoints: readonly string[];
  proxyUrl?: string;
}): Promise<string> {
  const catalog = loadProfileModelCatalog(input.agentDir, input.allowedEndpoints);
  if (!catalog.fromProfile) throw new Error('no profile model catalog available');
  // Match the exact ID first: catalog IDs may contain `/`
  // (e.g. hf.co/LiquidAI/...), so a first-slash split is
  // only a legacy fallback when no exact entry exists.
  const exact = catalog.models.filter((m) => m.id === input.model);
  const entry: ProfileModel | undefined =
    exact.length === 1
      ? exact[0]
      : (() => {
          const slash = input.model.indexOf('/');
          if (slash <= 0) return undefined;
          return catalog.models.find(
            (m) =>
              m.provider === input.model.slice(0, slash) && m.id === input.model.slice(slash + 1),
          );
        })();
  if (!entry) throw new Error('title model is not in the local profile catalog');
  if (!entry?.baseUrl) throw new Error('title model has no local endpoint');
  const modelId = entry.id;
  const excerpt = boundedSessionExcerpt(input.sessionDir, input.sessionId);
  const proxy = input.proxyUrl ?? process.env['HTTP_PROXY'] ?? 'http://pi-egress:3128';
  const body = await postViaProxy(
    proxy,
    `${entry.baseUrl.replace(/\/+$/, '')}/chat/completions`,
    JSON.stringify({
      model: modelId,
      messages: [
        {
          role: 'system',
          content:
            'Generate a concise session title (max 8 words, plain text, no quotes). Reply with only the title.',
        },
        { role: 'user', content: excerpt },
      ],
      stream: false,
    }),
  );
  const parsed = JSON.parse(body) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const content = parsed.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('title model returned no title');
  return validateTitle(content);
}
