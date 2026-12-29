import { createHash, createHmac } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

/**
 * Worker file service (task 06.1). Access is limited to
 * explicit allowed roots; clients use opaque HMAC-bound
 * handles, never raw paths. Protected files (credentials,
 * sessions, keys, .env) are always denied. Mutations
 * require an injected approval check and are audited.
 */
export const PROTECTED_BASENAMES = new Set([
  'auth.json',
  'models-store.json',
  '.env',
  'id_rsa',
  'id_ed25519',
  '.npmrc',
]);

export interface FileServiceOptions {
  readonly roots: readonly string[];
  readonly secret: string;
  readonly maxReadBytes?: number;
  readonly maxListEntries?: number;
  readonly approve?: (action: string, handle: string) => boolean;
  readonly audit?: (entry: { action: string; handle: string }) => void;
}

export interface FileEntry {
  readonly name: string;
  /** Canonical display path of an allowed root (roots only). */
  readonly path?: string;
  readonly handle: string;
  readonly kind: 'file' | 'directory';
  readonly sizeBytes: number | null;
}

export class FileServiceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'FileServiceError';
  }
}

export class FileService {
  private readonly generation = Date.now().toString(36);

  constructor(private readonly options: FileServiceOptions) {}

  private sign(payload: string): string {
    return createHmac('sha256', this.options.secret)
      .update(`${this.generation}:${payload}`)
      .digest('hex');
  }

  private handleFor(absolutePath: string): string {
    return `${Buffer.from(absolutePath).toString('base64url')}.${this.sign(absolutePath)}`;
  }

  private resolveHandle(handle: string): string {
    const [encoded, signature] = handle.split('.');
    if (!encoded || !signature) throw new FileServiceError('invalid_handle', 'malformed handle');
    const absolutePath = Buffer.from(encoded, 'base64url').toString('utf8');
    if (this.sign(absolutePath) !== signature) {
      throw new FileServiceError('invalid_handle', 'handle signature mismatch');
    }
    return absolutePath;
  }

  private canonical(path: string): string {
    const resolved = resolve(path);
    let canonical = resolved;
    if (existsSync(resolved)) canonical = realpathSync(resolved);
    const inside = this.options.roots.some((root) => {
      const rootCanonical = existsSync(root) ? realpathSync(root) : resolve(root);
      return canonical === rootCanonical || canonical.startsWith(rootCanonical + sep);
    });
    if (!inside) throw new FileServiceError('outside_roots', 'path is outside allowed roots');
    const basename = canonical.split(sep).pop() ?? '';
    if (PROTECTED_BASENAMES.has(basename)) {
      throw new FileServiceError('protected_path', 'protected path is denied');
    }
    if (canonical.split(sep).includes('sessions')) {
      throw new FileServiceError('protected_path', 'session store is denied');
    }
    return canonical;
  }

  list(handle: string): FileEntry[] {
    const dir = this.canonical(this.resolveHandle(handle));
    if (!statSync(dir).isDirectory())
      throw new FileServiceError('not_directory', 'handle is not a directory');
    const entries = readdirSync(dir, { withFileTypes: true })
      .slice(0, this.options.maxListEntries ?? 200)
      .map((entry) => {
        const path = join(dir, entry.name);
        return {
          name: entry.name,
          handle: this.handleFor(path),
          kind: entry.isDirectory() ? ('directory' as const) : ('file' as const),
          sizeBytes: entry.isFile() ? statSync(path).size : null,
        };
      })
      .filter((entry) => !PROTECTED_BASENAMES.has(entry.name));
    return entries;
  }

  read(handle: string): { handle: string; content: string; sizeBytes: number } {
    const path = this.canonical(this.resolveHandle(handle));
    const stat = statSync(path);
    if (!stat.isFile()) throw new FileServiceError('not_file', 'handle is not a file');
    if (stat.size > (this.options.maxReadBytes ?? 1_000_000)) {
      throw new FileServiceError('too_large', 'file exceeds read bound');
    }
    const bytes = readFileSync(path);
    if (bytes.includes(0))
      throw new FileServiceError('binary', 'binary files are not previewed as text');
    return { handle, content: bytes.toString('utf8'), sizeBytes: bytes.length };
  }

  /** Byte-exact read for downloads/previews: no text or
   *  NUL-byte rejection. Bounded by maxReadBytes. */
  readBytes(handle: string): { handle: string; bytes: Buffer; sizeBytes: number } {
    const path = this.canonical(this.resolveHandle(handle));
    const stat = statSync(path);
    if (!stat.isFile()) throw new FileServiceError('not_file', 'handle is not a file');
    if (stat.size > (this.options.maxReadBytes ?? 1_000_000)) {
      throw new FileServiceError('too_large', 'file exceeds read bound');
    }
    const bytes = readFileSync(path);
    return { handle, bytes, sizeBytes: bytes.length };
  }

  /** Byte-exact write of an existing handle. Refuses to
   *  overwrite an existing file unless overwrite is set. */
  writeBytes(handle: string, bytes: Buffer, opts: { overwrite?: boolean } = {}): void {
    this.requireApproval('write', handle);
    const path = this.canonical(this.resolveHandle(handle));
    if (existsSync(path) && statSync(path).isFile() && !opts.overwrite) {
      throw new FileServiceError('exists', 'file already exists');
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }

  /** Create a new file under an existing directory handle.
   *  The name must be a single path segment. Returns the new
   *  file's handle for immediate listing/download. */
  createIn(
    parentHandle: string,
    name: string,
    bytes: Buffer,
    opts: { overwrite?: boolean } = {},
  ): { handle: string; name: string } {
    if (
      !name ||
      name === '.' ||
      name === '..' ||
      name.includes('/') ||
      name.includes(sep) ||
      name.includes('\0')
    ) {
      throw new FileServiceError('invalid_name', 'file name must be a single path segment');
    }
    this.requireApproval('write', parentHandle);
    const parent = this.canonical(this.resolveHandle(parentHandle));
    if (!statSync(parent).isDirectory())
      throw new FileServiceError('not_directory', 'parent handle is not a directory');
    const target = join(parent, name);
    if (existsSync(target) && !opts.overwrite) {
      throw new FileServiceError('exists', 'file already exists');
    }
    writeFileSync(target, bytes);
    return { handle: this.handleFor(target), name };
  }

  private requireApproval(action: string, handle: string): void {
    if (!this.options.approve?.(action, handle)) {
      throw new FileServiceError('approval_required', `${action} requires approval`);
    }
    this.options.audit?.({ action, handle });
  }

  write(handle: string, content: string): void {
    this.requireApproval('write', handle);
    const path = this.canonical(this.resolveHandle(handle));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }

  move(fromHandle: string, toHandle: string): void {
    this.requireApproval('move', fromHandle);
    const from = this.canonical(this.resolveHandle(fromHandle));
    const to = this.canonical(this.resolveHandle(toHandle));
    const data = readFileSync(from);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, data);
    rmSync(from, { force: true });
  }

  remove(handle: string): void {
    this.requireApproval('delete', handle);
    const path = this.canonical(this.resolveHandle(handle));
    rmSync(path, { recursive: true, force: true });
  }

  rootHandles(): FileEntry[] {
    return this.options.roots.map((root) => ({
      name: root.split(sep).filter(Boolean).pop() ?? root,
      path: resolve(root),
      handle: this.handleFor(resolve(root)),
      kind: 'directory' as const,
      sizeBytes: null,
    }));
  }
}

export function digestOf(text: string): string {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}
