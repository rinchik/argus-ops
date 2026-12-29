import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitService } from '../src/git-service.js';

let dir: string;
let repo: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function initRepo(): void {
  dir = mkdtempSync(join(tmpdir(), 'argus-git-'));
  repo = join(dir, 'repo');
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.invalid']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test']);
}

describe('GitService (06.4)', () => {
  it('reports status and branches, rejects outside repos and unapproved checkout', async () => {
    initRepo();
    const service = new GitService({ roots: [dir], approve: () => false });
    expect(await service.status(repo)).toContain('##');
    await expect(service.status('/tmp')).rejects.toThrow(/outside allowed roots|does not exist/);
    await expect(service.checkout(repo, 'main')).rejects.toThrow(/approval/);
  });

  it('distinguishes non-repository, missing and denied paths', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-git-'));
    const plain = join(dir, 'plain');
    execFileSync('mkdir', ['-p', plain]);
    const service = new GitService({ roots: [dir], approve: () => false });
    await expect(service.status(plain)).rejects.toMatchObject({ code: 'git_not_a_repository' });
    await expect(service.status(join(dir, 'missing'))).rejects.toMatchObject({
      code: 'git_not_found',
    });
    await expect(service.status('/etc')).rejects.toMatchObject({ code: 'git_denied' });
  });

  it('checks out with approval', async () => {
    initRepo();
    execFileSync('git', ['-C', repo, 'commit', '--allow-empty', '-q', '-m', 'init']);
    execFileSync('git', ['-C', repo, 'checkout', '-q', '-b', 'feature']);
    execFileSync('git', ['-C', repo, 'checkout', '-q', '-']);
    const service = new GitService({ roots: [dir], approve: () => true });
    await expect(service.checkout(repo, 'feature')).resolves.toContain('Switched to branch');
  });
});
