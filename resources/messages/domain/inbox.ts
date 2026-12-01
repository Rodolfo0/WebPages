import type { FORM_SUBMISSION_STATUSES } from '../../../database/d1/schema';
import { readStoredFormSubmission, type StoredFormSubmission } from './forms';

/** Private inbox policy (Issue 19): views, status transitions, pagination and response shapes. */

export type MessageStatus = (typeof FORM_SUBMISSION_STATUSES)[number];

export const INBOX_VIEWS = ['inbox', 'unread', 'archived'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

export const INBOX_VIEW_STATUSES = {
  inbox: ['unread', 'read'],
  unread: ['unread'],
  archived: ['archived'],
} as const satisfies Record<InboxView, readonly MessageStatus[]>;

export const INBOX_PAGE_SIZE = 25;
export const INBOX_EXCERPT_MAX = 140;
export const INBOX_REQUEST_MAX_BYTES = 1024;

const MESSAGE_ID_MAX = 128;

export const MESSAGE_ACTIONS = ['mark_read', 'archive', 'restore'] as const;
export type MessageAction = (typeof MESSAGE_ACTIONS)[number];

/**
 * The client sends an action instead of a final status, and the write only applies from these
 * statuses. Otherwise a tab that marks a message as read on opening could silently unarchive one
 * that another tab has just archived.
 */
export const MESSAGE_TRANSITIONS = {
  mark_read: { from: ['unread'], to: 'read' },
  archive: { from: ['unread', 'read'], to: 'archived' },
  restore: { from: ['archived'], to: 'read' },
} as const satisfies Record<MessageAction, { from: readonly MessageStatus[]; to: MessageStatus }>;

/** Position of the last row of a page. `created_at` has one-second precision, so ids break ties. */
export type InboxCursor = { createdAt: number; id: string };

export type MessageSummary = {
  id: string;
  status: MessageStatus;
  createdAt: string;
  formType: string;
  /** Null when the stored payload cannot be interpreted; the message can still be managed. */
  content: { name: string; email: string; excerpt: string } | null;
};

export type MessageDetail = {
  id: string;
  status: MessageStatus;
  createdAt: string;
  formType: string;
  content: StoredFormSubmission['payload'] | null;
};

export type MessageCounts = Record<MessageStatus, number>;

export type InboxPage = {
  project: { name: string };
  canManage: boolean;
  counts: MessageCounts;
  messages: MessageSummary[];
  nextCursor: string | null;
};

export type StoredMessageRow = {
  id: string;
  status: MessageStatus;
  createdAt: Date;
  formType: string;
  payloadVersion: number;
  payloadJson: string;
};

/** Missing means the default view; anything unknown is `null` so the caller can reject it. */
export function parseInboxView(value: string | null): InboxView | null {
  if (value === null) return 'inbox';
  return (INBOX_VIEWS as readonly string[]).includes(value) ? value as InboxView : null;
}

export function parseMessageAction(body: unknown): MessageAction | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'action') return null;
  const { action } = body as { action: unknown };
  return typeof action === 'string' && (MESSAGE_ACTIONS as readonly string[]).includes(action)
    ? action as MessageAction
    : null;
}

export function isMessageId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MESSAGE_ID_MAX;
}

export function encodeInboxCursor(cursor: InboxCursor) {
  return `${cursor.createdAt}_${cursor.id}`;
}

/** A cursor only says where to continue. It grants nothing: every query re-checks access. */
export function parseInboxCursor(value: string): InboxCursor | null {
  const match = /^(\d{1,15})_(.+)$/.exec(value);
  if (!match || !isMessageId(match[2])) return null;
  return { createdAt: Number(match[1]), id: match[2] };
}

/** One line of at most `INBOX_EXCERPT_MAX` graphemes, so composed characters are never split. */
export function messageExcerpt(text: string, max = INBOX_EXCERPT_MAX) {
  const line = text.replace(/\s+/g, ' ').trim();
  let excerpt = '';
  let count = 0;
  for (const { segment } of new Intl.Segmenter('es', { granularity: 'grapheme' }).segment(line)) {
    if (count === max) return `${excerpt.trimEnd()}…`;
    excerpt += segment;
    count += 1;
  }
  return excerpt;
}

export function toMessageSummary(row: StoredMessageRow): MessageSummary {
  const stored = readStoredFormSubmission(row);
  return {
    id: row.id,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    formType: row.formType,
    content: stored && {
      name: stored.payload.name,
      email: stored.payload.email,
      excerpt: messageExcerpt(stored.payload.message),
    },
  };
}

export function toMessageDetail(row: StoredMessageRow): MessageDetail {
  return {
    id: row.id,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    formType: row.formType,
    content: readStoredFormSubmission(row)?.payload ?? null,
  };
}
