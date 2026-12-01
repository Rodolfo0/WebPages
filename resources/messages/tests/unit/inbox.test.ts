import { describe, expect, it } from 'vitest';
import {
  encodeInboxCursor,
  INBOX_EXCERPT_MAX,
  MESSAGE_TRANSITIONS,
  messageExcerpt,
  parseInboxCursor,
  parseInboxView,
  parseMessageAction,
  type StoredMessageRow,
  toMessageDetail,
  toMessageSummary,
} from '../../domain/inbox';

const fields = { name: 'Ana López', email: 'ana@example.test', message: 'Hola,\n\nme interesa tu trabajo.' };
const row: StoredMessageRow = {
  id: 'message-1',
  status: 'unread',
  createdAt: new Date('2026-11-26T18:00:00.000Z'),
  formType: 'contact',
  payloadVersion: 1,
  payloadJson: JSON.stringify(fields),
};

describe('inbox requests', () => {
  it('defaults to the inbox view and rejects unknown views', () => {
    expect(parseInboxView(null)).toBe('inbox');
    expect(parseInboxView('archived')).toBe('archived');
    expect(parseInboxView('')).toBeNull();
    expect(parseInboxView('toString')).toBeNull();
  });

  it('accepts only a known action and nothing else', () => {
    expect(parseMessageAction({ action: 'archive' })).toBe('archive');
    for (const body of [null, [], 'archive', {}, { action: 'delete' }, { action: ['archive'] }, { action: 'archive', status: 'read' }]) {
      expect(parseMessageAction(body)).toBeNull();
    }
  });

  it('never unarchives a message by marking it as read', () => {
    expect(MESSAGE_TRANSITIONS.mark_read.from).toEqual(['unread']);
    expect(MESSAGE_TRANSITIONS.archive.from).not.toContain('archived');
    expect(MESSAGE_TRANSITIONS.restore).toEqual({ from: ['archived'], to: 'read' });
  });

  it('round-trips cursors and rejects malformed ones', () => {
    const cursor = { createdAt: 1_795_716_000_000, id: 'a_b-c' };
    expect(parseInboxCursor(encodeInboxCursor(cursor))).toEqual(cursor);
    for (const value of ['', '1', '1_', '_a', '-1_a', 'x_a', '1.5_a', `1_${'a'.repeat(129)}`, `${'9'.repeat(16)}_a`]) {
      expect(parseInboxCursor(value)).toBeNull();
    }
  });
});

describe('message excerpts', () => {
  it('collapses whitespace into one line', () => {
    expect(messageExcerpt(' Hola,\n\n\tmundo ')).toBe('Hola, mundo');
  });

  it('cuts long text only between complete characters', () => {
    const family = '👩‍👩‍👧';
    expect(messageExcerpt(family.repeat(3), 2)).toBe(`${family.repeat(2)}…`);
    expect(messageExcerpt('a'.repeat(INBOX_EXCERPT_MAX))).toBe('a'.repeat(INBOX_EXCERPT_MAX));
    expect(messageExcerpt('a'.repeat(INBOX_EXCERPT_MAX + 1))).toBe(`${'a'.repeat(INBOX_EXCERPT_MAX)}…`);
  });
});

describe('message views', () => {
  it('sends the full message only in the detail', () => {
    expect(toMessageSummary(row)).toEqual({
      id: 'message-1',
      status: 'unread',
      createdAt: '2026-11-26T18:00:00.000Z',
      formType: 'contact',
      content: { name: fields.name, email: fields.email, excerpt: 'Hola, me interesa tu trabajo.' },
    });
    expect(toMessageDetail(row).content).toEqual(fields);
  });

  it('does not expose payloads it cannot interpret', () => {
    for (const broken of [
      { ...row, payloadVersion: 2 },
      { ...row, formType: 'newsletter' },
      { ...row, payloadJson: '{"secret":"texto"}' },
      { ...row, payloadJson: 'no es json' },
    ]) {
      expect(toMessageSummary(broken).content).toBeNull();
      expect(toMessageDetail(broken).content).toBeNull();
      expect(JSON.stringify([toMessageSummary(broken), toMessageDetail(broken)])).not.toContain('texto');
    }
  });
});
