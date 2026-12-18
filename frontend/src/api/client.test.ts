import { describe, expect, it } from 'vitest';
import { buildObsidianUri, parseSseBuffer } from './client';

describe('buildObsidianUri', () => {
  it('encodes vault name and nested file path cleanly', () => {
    const uri = buildObsidianUri('Second Brain', 'System_Engineering/Test Notiz.md');
    expect(uri).toBe(
      'obsidian://open?vault=Second%20Brain&file=System_Engineering%2FTest%20Notiz.md',
    );
  });

  it('returns empty string if vault name or path is empty', () => {
    expect(buildObsidianUri('', 'Inbox/Test.md')).toBe('');
    expect(buildObsidianUri('Second Brain', '')).toBe('');
  });
});

describe('parseSseBuffer', () => {
  it('extracts complete frames and keeps incomplete trailing fragment', () => {
    const chunk1 =
      'event: meta\ndata: {"turn_id":"t-1","chat_id":"c-1"}\n\n' +
      'event: chunk\ndata: {"text":"Hallo ' ;
    const first = parseSseBuffer(chunk1);
    expect(first.events).toEqual([
      { event: 'meta', data: { turn_id: 't-1', chat_id: 'c-1' } },
    ]);
    expect(first.remainder).toBe('event: chunk\ndata: {"text":"Hallo ');

    const second = parseSseBuffer(first.remainder + 'Welt"}\n\n');
    expect(second.events).toEqual([
      { event: 'chunk', data: { text: 'Hallo Welt' } },
    ]);
    expect(second.remainder).toBe('');
  });
});
