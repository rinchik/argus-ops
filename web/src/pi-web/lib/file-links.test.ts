import { describe, expect, it } from 'vitest';
import { isDirectLocalFileHref } from './file-links.js';

describe('isDirectLocalFileHref', () => {
  it('detects file URLs and Windows drive paths', () => {
    expect(isDirectLocalFileHref('file:///Volumes/Projects/workspace/a.md')).toBe(true);
    expect(isDirectLocalFileHref('FILE:///C:/Users/x/a.md')).toBe(true);
    expect(isDirectLocalFileHref('C:\\Users\\x\\a.md')).toBe(true);
    expect(isDirectLocalFileHref('D:/docs/a.md')).toBe(true);
  });

  it('leaves web, relative, and anchor hrefs alone', () => {
    expect(isDirectLocalFileHref('https://example.com/a')).toBe(false);
    expect(isDirectLocalFileHref('./a.md')).toBe(false);
    expect(isDirectLocalFileHref('/docs/a.md')).toBe(false);
    expect(isDirectLocalFileHref('#heading')).toBe(false);
    expect(isDirectLocalFileHref(undefined)).toBe(false);
    expect(isDirectLocalFileHref('')).toBe(false);
  });
});
