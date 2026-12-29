import { z } from 'zod';
import type { FastifyInstance } from 'fastify';

/**
 * Native git routes (task 06.4). Read operations return
 * plain status/diff text; mutations are named, approval-
 * gated in the worker, and audited there.
 */
export interface NativeGitOptions {
  readonly provider: () => {
    status(repo: string): Promise<string>;
    diff(repo: string): Promise<string>;
    branches(repo: string): Promise<string>;
    checkout(repo: string, branch: string): Promise<string>;
    addWorktree(repo: string, path: string, branch: string): Promise<string>;
    removeWorktree(repo: string, path: string): Promise<string>;
  };
}

export function registerNativeGitRoutes(app: FastifyInstance, options: NativeGitOptions): void {
  app.get('/v1/native-git/status', async (req, reply) => {
    const repo = (req.query as { repo?: string }).repo;
    if (!repo)
      return reply.code(400).send({ error: { code: 'invalid_body', message: 'repo is required' } });
    try {
      return reply.send({ status: await options.provider().status(repo) });
    } catch (error) {
      return gitErrorReply(reply, error);
    }
  });

  app.get('/v1/native-git/diff', async (req, reply) => {
    const repo = (req.query as { repo?: string }).repo;
    if (!repo)
      return reply.code(400).send({ error: { code: 'invalid_body', message: 'repo is required' } });
    try {
      return reply.send({ diff: await options.provider().diff(repo) });
    } catch (error) {
      return gitErrorReply(reply, error);
    }
  });

  app.get('/v1/native-git/branches', async (req, reply) => {
    const repo = (req.query as { repo?: string }).repo;
    if (!repo)
      return reply.code(400).send({ error: { code: 'invalid_body', message: 'repo is required' } });
    try {
      return reply.send({ branches: await options.provider().branches(repo) });
    } catch (error) {
      return gitErrorReply(reply, error);
    }
  });

  app.post('/v1/native-git/checkout', async (req, reply) => {
    const parsed = z
      .object({ repo: z.string().min(1), branch: z.string().min(1) })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'repo and branch are required' } });
    }
    try {
      return reply.send({
        ok: true,
        output: await options.provider().checkout(parsed.data.repo, parsed.data.branch),
      });
    } catch (error) {
      return gitErrorReply(reply, error);
    }
  });

  app.post('/v1/native-git/worktree', async (req, reply) => {
    const parsed = z
      .object({ repo: z.string().min(1), path: z.string().min(1), branch: z.string().min(1) })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'repo, path, and branch are required' } });
    }
    try {
      return reply.send({
        ok: true,
        output: await options
          .provider()
          .addWorktree(parsed.data.repo, parsed.data.path, parsed.data.branch),
      });
    } catch (error) {
      return gitErrorReply(reply, error);
    }
  });

  app.delete('/v1/native-git/worktree', async (req, reply) => {
    const parsed = z
      .object({ repo: z.string().min(1), path: z.string().min(1) })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'repo and path are required' } });
    }
    try {
      return reply.send({
        ok: true,
        output: await options.provider().removeWorktree(parsed.data.repo, parsed.data.path),
      });
    } catch (error) {
      return gitErrorReply(reply, error);
    }
  });
}

function gitErrorReply(reply: import('fastify').FastifyReply, error: unknown) {
  const message = messageOf(error);
  if (/denied/i.test(message))
    return reply.code(403).send({ error: { code: 'git_denied', message } });
  if (/not found/i.test(message))
    return reply.code(404).send({ error: { code: 'git_not_found', message } });
  return reply.code(502).send({ error: { code: 'git_failed', message } });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'git operation failed';
}
