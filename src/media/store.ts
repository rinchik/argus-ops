import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Attachment file store (Phase 10, ADR-0022 in part).
 *
 * Bytes live as content-addressed files under a data directory; SQLite
 * holds only metadata (see Store.createAttachment). Magic-byte
 * sniffing decides the type — a client-supplied Content-Type is never
 * trusted alone. Base64 exists only transiently at the Pi RPC boundary.
 */

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 4;

export interface StoredAttachment {
  readonly id: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export class MediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaError';
  }
}

const EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
};

/** Sniff a type from magic bytes / text heuristic, or null if unsupported. */
export function sniffMimeType(data: Buffer): string | null {
  if (
    data.length >= 8 &&
    data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return 'image/jpeg';
  }
  if (data.length >= 6 && data.subarray(0, 6).toString('ascii').startsWith('GIF8')) {
    return 'image/gif';
  }
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString('ascii') === 'RIFF' &&
    data.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (data.length >= 5 && data.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  if (data.length > 0 && !data.includes(0)) {
    // Plain text heuristic: valid UTF-8 with no NUL bytes.
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(data);
      return 'text/plain';
    } catch {
      return null;
    }
  }
  return null;
}

export class MediaStore {
  constructor(private readonly root: string) {}

  /** Store bytes; identical content deduplicates to one file. */
  save(data: Buffer, filename: string, _source: string): StoredAttachment {
    if (data.length === 0) throw new MediaError('attachment is empty');
    if (data.length > MAX_ATTACHMENT_BYTES) {
      throw new MediaError(`attachment exceeds ${MAX_ATTACHMENT_BYTES} bytes`);
    }
    const mimeType = sniffMimeType(data);
    if (!mimeType) {
      throw new MediaError('attachment type not supported (images, PDF, or text only)');
    }
    const sha256 = createHash('sha256').update(data).digest('hex');
    const id = `${sha256}${EXTENSIONS[mimeType] ?? ''}`;
    mkdirSync(this.root, { recursive: true });
    const path = join(this.root, id);
    if (!existsSync(path)) writeFileSync(path, data);
    return { id, filename: sanitizeFilename(filename), mimeType, sizeBytes: data.length, sha256 };
  }

  read(id: string): { data: Buffer; mimeType: string } | null {
    // Ids are sha256 + known extension only; reject anything else outright.
    if (!/^[a-f0-9]{64}(\.(png|jpg|gif|webp|pdf|txt))?$/.test(id)) return null;
    const path = join(this.root, id);
    if (!existsSync(path)) return null;
    const data = readFileSync(path);
    const mimeType = sniffMimeType(data);
    if (!mimeType) return null;
    return { data, mimeType };
  }
}

export function sanitizeFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop()?.trim() ?? '';
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return cleaned.length > 0 && !cleaned.startsWith('.') ? cleaned : 'attachment';
}

export function isImageMime(mimeType: string): boolean {
  return mimeType.startsWith('image/');
}
