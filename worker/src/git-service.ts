import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { sep } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Worker git service (task 06.4). Structured argv only —
 * never a shell. Read operations are free; checkout,
 * worktree, rename, archive, and delete require an
 * injected approval check and are audited. All paths
 * must be inside allowed roots.
 */
export interface GitServiceOptions {
  readonly roots: readonly string[];
  readonly approve?: (action: string, repo: string) => boolean;
  readonly audit?: (entry: { action: string; repo: string }) => void;
}

export class GitServiceError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'git_denied'
      | 'git_not_found'
      | 'git_not_a_repository'
      | 'git_failed' = 'git_failed',
  ) {
    super(message);
    this.name = 'GitServiceError';
  }
}

export class GitService {
  constructor(private readonly options: GitServiceOptions) {}

  private repo(repo: string): string {
    if (!existsSync(repo)) throw new GitServiceError('repository does not exist', 'git_not_found');
    const canonical = realpathSync(repo);
    const inside = this.options.roots.some((root) => {
      const rootCanonical = existsSync(root) ? realpathSync(root) : root;
      return canonical === rootCanonical || canonical.startsWith(rootCanonical + sep);
    });
    if (!inside) throw new GitServiceError('repository outside allowed roots', 'git_denied');
    return canonical;
  }

  private async run(cwd: string, args: readonly string[]): Promise<string> {
    try {
      const { stdout, stderr } = await execFileAsync('git', ['-C', cwd, ...args], {
        timeout: 10_000,
      });
      return `${stdout}${stderr}`.trim();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown';
      // git exits 128 with "not a git repository" for an
      // approved non-repository directory: a normal result,
      // not a scope denial.
      if (/not a git repository/i.test(message)) {
        throw new GitServiceError('not a git repository', 'git_not_a_repository');
      }
      throw new GitServiceError(`git ${args[0] ?? ''} failed`, 'git_failed');
    }
  }

  private requireApproval(action: string, repo: string): void {
    if (!this.options.approve?.(action, repo))
      throw new GitServiceError(`${action} requires approval`, 'git_denied');
    this.options.audit?.({ action, repo });
  }

  async status(repo: string): Promise<string> {
    return this.run(this.repo(repo), ['status', '--porcelain=v1', '--branch']);
  }

  async diff(repo: string): Promise<string> {
    return this.run(this.repo(repo), ['diff', '--stat']);
  }

  async branches(repo: string): Promise<string> {
    return this.run(this.repo(repo), ['branch', '--format=%(refname:short)']);
  }

  async checkout(repo: string, branch: string): Promise<string> {
    const canonical = this.repo(repo);
    this.requireApproval('checkout', canonical);
    if (branch.includes('..') || branch.startsWith('-'))
      throw new GitServiceError('invalid branch name');
    return this.run(canonical, ['checkout', branch]);
  }

  async addWorktree(repo: string, path: string, branch: string): Promise<string> {
    const canonical = this.repo(repo);
    this.requireApproval('worktree-add', canonical);
    return this.run(canonical, ['worktree', 'add', path, branch]);
  }

  async removeWorktree(repo: string, path: string): Promise<string> {
    const canonical = this.repo(repo);
    this.requireApproval('worktree-remove', canonical);
    return this.run(canonical, ['worktree', 'remove', path]);
  }
}
