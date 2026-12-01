import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { createDb } from '../../../database/d1/client';
import { formSubmissions, projects, type ProjectPermissionCode } from '../../../database/d1/schema';
import type { AuthUser } from '../../auth';
import { projectAccessDenied } from '../../projects/domain/access';
// Not the `projects/server` index: it loads the block components and their CSS.
import { projectPermissionPredicate } from '../../projects/server/access';
import {
  encodeInboxCursor,
  INBOX_PAGE_SIZE,
  INBOX_VIEW_STATUSES,
  type InboxCursor,
  type InboxPage,
  type InboxView,
  isMessageId,
  MESSAGE_TRANSITIONS,
  type MessageAction,
  type MessageCounts,
  type MessageDetail,
  type MessageStatus,
  toMessageDetail,
  toMessageSummary,
} from '../domain/inbox';

const messageColumns = {
  id: formSubmissions.id,
  status: formSubmissions.status,
  createdAt: formSubmissions.createdAt,
  formType: formSubmissions.formType,
  payloadVersion: formSubmissions.payloadVersion,
  payloadJson: formSubmissions.payloadJson,
};

/** One message of one project, only if the user's active membership has the permission. */
function accessibleMessage(
  authUser: AuthUser,
  projectId: string,
  messageId: string,
  permission: ProjectPermissionCode,
) {
  return and(
    eq(formSubmissions.id, messageId),
    eq(formSubmissions.projectId, projectId),
    projectPermissionPredicate(authUser.id, projectId, permission),
  );
}

/**
 * Lists a page of the inbox.
 *
 * The three queries run in one D1 batch, hence one transaction, and each carries the permission
 * condition. The project row tells "no access" apart from "empty inbox".
 */
export async function listMessages(
  database: D1Database,
  authUser: AuthUser,
  projectId: string,
  options: { view: InboxView; cursor: InboxCursor | null },
): Promise<InboxPage> {
  if (!projectId.trim()) throw projectAccessDenied();

  const db = createDb(database);
  const canRead = projectPermissionPredicate(authUser.id, projectId, 'messages:read');
  const { cursor } = options;

  const [projectRows, countRows, rows] = await db.batch([
    db.select({
      name: projects.name,
      canManage: sql<number>`CASE WHEN ${projectPermissionPredicate(
        authUser.id,
        projectId,
        'messages:manage',
      )} THEN 1 ELSE 0 END`,
    }).from(projects).where(and(eq(projects.id, projectId), canRead)).limit(1),
    db.select({ status: formSubmissions.status, total: count() })
      .from(formSubmissions)
      .where(and(eq(formSubmissions.projectId, projectId), canRead))
      .groupBy(formSubmissions.status),
    db.select(messageColumns)
      .from(formSubmissions)
      .where(and(
        eq(formSubmissions.projectId, projectId),
        inArray(formSubmissions.status, [...INBOX_VIEW_STATUSES[options.view]]),
        cursor
          ? sql`(${formSubmissions.createdAt}, ${formSubmissions.id}) < (${cursor.createdAt}, ${cursor.id})`
          : undefined,
        canRead,
      ))
      .orderBy(desc(formSubmissions.createdAt), desc(formSubmissions.id))
      .limit(INBOX_PAGE_SIZE + 1),
  ]);

  const project = projectRows[0];
  if (!project) throw projectAccessDenied();

  const counts: MessageCounts = { unread: 0, read: 0, archived: 0 };
  for (const row of countRows) counts[row.status] = row.total;

  const page = rows.slice(0, INBOX_PAGE_SIZE);
  const last = page.at(-1);
  return {
    project: { name: project.name },
    canManage: project.canManage === 1,
    counts,
    messages: page.map(toMessageSummary),
    nextCursor: last && rows.length > INBOX_PAGE_SIZE
      ? encodeInboxCursor({ createdAt: last.createdAt.getTime(), id: last.id })
      : null,
  };
}

/** Reading never changes the message; the client marks it as read with an explicit action. */
export async function getMessage(
  database: D1Database,
  authUser: AuthUser,
  projectId: string,
  messageId: string,
): Promise<MessageDetail> {
  if (!isMessageId(messageId)) throw projectAccessDenied();

  const [row] = await createDb(database)
    .select(messageColumns)
    .from(formSubmissions)
    .where(accessibleMessage(authUser, projectId, messageId, 'messages:read'))
    .limit(1);
  if (!row) throw projectAccessDenied();
  return toMessageDetail(row);
}

/**
 * Applies an action if the message is in one of its source statuses. When it is not, the current
 * status is returned unchanged, which makes repeated and late actions harmless.
 */
export async function applyMessageAction(
  database: D1Database,
  authUser: AuthUser,
  projectId: string,
  messageId: string,
  action: MessageAction,
): Promise<{ id: string; status: MessageStatus }> {
  if (!isMessageId(messageId)) throw projectAccessDenied();

  const db = createDb(database);
  const { from, to } = MESSAGE_TRANSITIONS[action];
  const target = accessibleMessage(authUser, projectId, messageId, 'messages:manage');
  const columns = { id: formSubmissions.id, status: formSubmissions.status };

  const [updated] = await db
    .update(formSubmissions)
    .set({ status: to })
    .where(and(target, inArray(formSubmissions.status, [...from])))
    .returning(columns);
  if (updated) return updated;

  const [current] = await db.select(columns).from(formSubmissions).where(target).limit(1);
  if (!current) throw projectAccessDenied();
  return current;
}

export async function deleteMessage(
  database: D1Database,
  authUser: AuthUser,
  projectId: string,
  messageId: string,
) {
  if (!isMessageId(messageId)) throw projectAccessDenied();

  const [deleted] = await createDb(database)
    .delete(formSubmissions)
    .where(accessibleMessage(authUser, projectId, messageId, 'messages:manage'))
    .returning({ id: formSubmissions.id });
  if (!deleted) throw projectAccessDenied();
  return { deleted: true } as const;
}
