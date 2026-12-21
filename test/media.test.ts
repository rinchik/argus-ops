import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import {
  MAX_ATTACHMENT_BYTES,
  MediaError,
  MediaStore,
  isImageMime,
  sanitizeFilename,
  sniffMimeType,
} from '../src/media/store.js';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png-payload'),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg-data')]);
const PDF = Buffer.from('%PDF-1.4 fake');
const TEXT = Buffer.from('hello log line\nsecond line\n', 'utf8');
const BINARY = Buffer.from([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe]);

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function tmpRoot(): string {
  dir = mkdtempSync(join(tmpdir(), 'argus-media-'));
  return dir;
}

describe('sniffMimeType', () => {
  it('identifies images, PDF and text by magic bytes, rejects binaries', () => {
    expect(sniffMimeType(PNG)).toBe('image/png');
    expect(sniffMimeType(JPEG)).toBe('image/jpeg');
    expect(sniffMimeType(Buffer.from('GIF89a....'))).toBe('image/gif');
    expect(
      sniffMimeType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])),
    ).toBe('image/webp');
    expect(sniffMimeType(PDF)).toBe('application/pdf');
    expect(sniffMimeType(TEXT)).toBe('text/plain');
    expect(sniffMimeType(BINARY)).toBeNull();
    expect(sniffMimeType(Buffer.alloc(0))).toBeNull();
  });
});

describe('MediaStore', () => {
  it('stores content-addressed, deduplicates, and reads back with sniffed type', () => {
    const root = tmpRoot();
    const store = new MediaStore(join(root, 'media'));
    const a = store.save(PNG, 'screenshot.png', 'web');
    const b = store.save(PNG, 'copy.png', 'web');
    expect(a.id).toBe(b.id);
    expect(a.mimeType).toBe('image/png');
    expect(a.sha256).toHaveLength(64);
    expect(existsSync(join(root, 'media', a.id))).toBe(true);
    const read = store.read(a.id);
    expect(read?.mimeType).toBe('image/png');
    expect(read?.data.equals(PNG)).toBe(true);
  });

  it('fails closed on empty, oversize and unsupported content', () => {
    const store = new MediaStore(join(tmpRoot(), 'media'));
    expect(() => store.save(Buffer.alloc(0), 'x.png', 'web')).toThrow(MediaError);
    expect(() => store.save(Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 0x41), 'x.txt', 'web')).toThrow(
      MediaError,
    );
    expect(() => store.save(BINARY, 'x.bin', 'web')).toThrow(MediaError);
  });

  it('rejects non-hash ids on read (path traversal guard)', () => {
    const store = new MediaStore(join(tmpRoot(), 'media'));
    expect(store.read('../etc/passwd')).toBeNull();
    expect(store.read('not-a-hash.png')).toBeNull();
    expect(store.read('0'.repeat(64) + '.png')).toBeNull(); // valid shape, absent file
  });

  it('sanitizes filenames and flags image MIME types', () => {
    expect(sanitizeFilename('../../evil.sh')).toBe('evil.sh');
    expect(sanitizeFilename('my photo (1).png')).toBe('my_photo__1_.png');
    expect(sanitizeFilename('')).toBe('attachment');
    expect(isImageMime('image/png')).toBe(true);
    expect(isImageMime('text/plain')).toBe(false);
  });
});

describe('Store attachment metadata', () => {
  it('creates, fetches, and lists attachments by message and task', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-db-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    const s = new Store(db, fts5);
    const conversation = s.createConversation({ source: 'web', channelId: 'c1', guildId: null });
    const task = s.createTask({ conversationId: conversation.id, source: 'web', prompt: 'p' });
    const message = s.appendMessage({
      conversationId: conversation.id,
      taskId: task.id,
      role: 'user',
      content: 'see attached',
    });
    const row = s.createAttachment({
      id: 'a'.repeat(64) + '.png',
      messageId: message.id,
      taskId: task.id,
      filename: 'shot.png',
      mimeType: 'image/png',
      sizeBytes: 42,
      sha256: 'a'.repeat(64),
      source: 'web',
    });
    expect(row.id).toBe('a'.repeat(64) + '.png');
    expect(s.getAttachment(row.id)?.filename).toBe('shot.png');
    expect(s.getAttachment('missing')).toBeNull();
    expect(s.listAttachmentsForMessage(message.id)).toHaveLength(1);
    expect(s.listAttachmentsForTask(task.id)).toHaveLength(1);
    expect(s.listAttachmentsForTask('other')).toHaveLength(0);
    s.close();
  });
});
