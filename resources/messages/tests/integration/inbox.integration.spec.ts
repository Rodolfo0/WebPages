import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { ProjectPermissionCode } from '../../../../database/d1/schema';
import { type MessageAction, type MessageStatus, parseInboxCursor } from '../../domain/inbox';
import { applyMessageAction, deleteMessage, getMessage, listMessages } from '../../server/inbox';
import { createTemporaryD1 } from '../../../../shared/testing/temporary-d1';

/** Exercises the private inbox SQL, mainly its access rules, against a real local D1. */

const fields = { name: 'Ana López', email: 'ana@example.test', message: 'Hola, me interesa tu trabajo.' };
const DENIED = { code: 'project_access_denied', status: 404 };

let database: D1Database;
let dispose: (() => Promise<void>) | undefined;

test.beforeAll(async () => {
  ({ database, dispose } = await createTemporaryD1());
});

test.afterAll(async () => {
  await dispose?.();
});

const run = (sql: string, ...values: unknown[]) => database.prepare(sql).bind(...values).run();

async function seedUser() {
  const id = randomUUID();
  const authUser = { id: `subject-${id}`, email: `${id}@example.test` };
  await run('INSERT INTO users (id, auth_subject, email) VALUES (?, ?, ?)', id, authUser.id, authUser.email);
  return { id, authUser };
}

/** A project with its system owner, as `createProjectWithOwner` leaves it. */
async function seedProject() {
  const owner = await seedUser();
  const projectId = randomUUID();
  const ownerRoleId = randomUUID();
  await run(
    `INSERT INTO projects (id, created_by, name, slug, status, draft_document_json) VALUES (?, ?, 'Portafolio', ?, 'draft', '{}')`,
    projectId, owner.id, `sitio-${projectId.slice(0, 8)}`,
  );
  await run(`INSERT INTO project_roles (id, project_id, name, kind) VALUES (?, ?, 'owner', 'system_owner')`, ownerRoleId, projectId);
  await run(`INSERT INTO project_members (project_id, user_id, role_id, status) VALUES (?, ?, ?, 'active')`, projectId, owner.id, ownerRoleId);
  return { projectId, owner: owner.authUser };
}

async function seedMember(projectId: string, permissions: ProjectPermissionCode[], status: 'active' | 'inactive' = 'active') {
  const member = await seedUser();
  const roleId = randomUUID();
  await run(`INSERT INTO project_roles (id, project_id, name, kind) VALUES (?, ?, ?, 'custom')`, roleId, projectId, `rol-${roleId}`);
  for (const permission of permissions) {
    await run('INSERT INTO project_role_permissions (project_id, role_id, permission_code) VALUES (?, ?, ?)', projectId, roleId, permission);
  }
  await run('INSERT INTO project_members (project_id, user_id, role_id, status) VALUES (?, ?, ?, ?)', projectId, member.id, roleId, status);
  return member.authUser;
}

async function seedMessage(projectId: string, options: { status?: MessageStatus; createdAt?: number; payload?: unknown } = {}) {
  const id = randomUUID();
  await run(
    `INSERT INTO form_submissions (id, project_id, form_id, form_type, payload_version, payload_json, status, created_at)
     VALUES (?, ?, 'block-contact', 'contact', 1, ?, ?, ?)`,
    id, projectId, JSON.stringify(options.payload ?? fields), options.status ?? 'unread', options.createdAt ?? 1_795_716_000_000,
  );
  return id;
}

async function storedStatus(id: string) {
  const row = await database.prepare('SELECT status FROM form_submissions WHERE id = ?').bind(id).first<{ status: string }>();
  return row?.status ?? null;
}

const firstPage = { view: 'inbox', cursor: null } as const;

test('enforces the permission of each operation for every kind of member', async () => {
  const { projectId, owner } = await seedProject();
  const members = [
    { label: 'owner', user: owner, read: true, manage: true },
    { label: 'read', user: await seedMember(projectId, ['messages:read']), read: true, manage: false },
    { label: 'manage', user: await seedMember(projectId, ['messages:manage']), read: false, manage: true },
    { label: 'both', user: await seedMember(projectId, ['messages:read', 'messages:manage']), read: true, manage: true },
    { label: 'other permissions', user: await seedMember(projectId, ['project:read', 'project:update']), read: false, manage: false },
    { label: 'inactive', user: await seedMember(projectId, ['messages:read', 'messages:manage'], 'inactive'), read: false, manage: false },
    { label: 'outsider', user: (await seedUser()).authUser, read: false, manage: false },
    { label: 'unknown', user: { id: 'no-local-user', email: 'x@example.test' }, read: false, manage: false },
  ];

  for (const { label, user, read, manage } of members) {
    await test.step(label, async () => {
      const id = await seedMessage(projectId);
      if (read) {
        const page = await listMessages(database, user, projectId, firstPage);
        expect(page.canManage).toBe(manage);
        expect(page.messages.map((message) => message.id)).toContain(id);
        expect((await getMessage(database, user, projectId, id)).content).toEqual(fields);
      } else {
        await expect(listMessages(database, user, projectId, firstPage)).rejects.toMatchObject(DENIED);
        await expect(getMessage(database, user, projectId, id)).rejects.toMatchObject(DENIED);
      }
      expect(await storedStatus(id)).toBe('unread');

      if (manage) {
        expect(await applyMessageAction(database, user, projectId, id, 'archive')).toEqual({ id, status: 'archived' });
        expect(await deleteMessage(database, user, projectId, id)).toEqual({ deleted: true });
        expect(await storedStatus(id)).toBeNull();
      } else {
        await expect(applyMessageAction(database, user, projectId, id, 'archive')).rejects.toMatchObject(DENIED);
        await expect(deleteMessage(database, user, projectId, id)).rejects.toMatchObject(DENIED);
        expect(await storedStatus(id)).toBe('unread');
      }
    });
  }
});

test('created_by alone grants nothing', async () => {
  const { projectId, owner } = await seedProject();
  const id = await seedMessage(projectId);
  const second = await seedUser();
  await run(
    `INSERT INTO project_members (project_id, user_id, role_id, status)
     SELECT ?, ?, id, 'active' FROM project_roles WHERE project_id = ? AND kind = 'system_owner'`,
    projectId, second.id, projectId,
  );
  await run(
    `UPDATE project_members SET status = 'inactive'
     WHERE project_id = ? AND user_id = (SELECT id FROM users WHERE auth_subject = ?)`,
    projectId, owner.id,
  );

  await expect(getMessage(database, owner, projectId, id)).rejects.toMatchObject(DENIED);
  expect((await getMessage(database, second.authUser, projectId, id)).id).toBe(id);
});

test('keeps the messages of each project apart, even for the owner of another one', async () => {
  const mine = await seedProject();
  const other = await seedProject();
  const foreignId = await seedMessage(other.projectId);
  await seedMessage(mine.projectId, { status: 'archived' });

  for (const projectId of [mine.projectId, other.projectId]) {
    await expect(getMessage(database, mine.owner, projectId, foreignId)).rejects.toMatchObject(DENIED);
    await expect(applyMessageAction(database, mine.owner, projectId, foreignId, 'archive')).rejects.toMatchObject(DENIED);
    await expect(deleteMessage(database, mine.owner, projectId, foreignId)).rejects.toMatchObject(DENIED);
  }
  expect(await storedStatus(foreignId)).toBe('unread');

  const page = await listMessages(database, mine.owner, mine.projectId, firstPage);
  expect(page).toMatchObject({ messages: [], counts: { unread: 0, read: 0, archived: 1 }, nextCursor: null });
  await expect(listMessages(database, mine.owner, other.projectId, firstPage)).rejects.toMatchObject(DENIED);
  await expect(listMessages(database, mine.owner, randomUUID(), firstPage)).rejects.toMatchObject(DENIED);
});

test('separates the views and counts every status', async () => {
  const { projectId, owner } = await seedProject();
  const unread = await seedMessage(projectId, { createdAt: 3000 });
  const read = await seedMessage(projectId, { status: 'read', createdAt: 2000 });
  const archived = await seedMessage(projectId, { status: 'archived', createdAt: 1000 });

  const expected = { inbox: [unread, read], unread: [unread], archived: [archived] } as const;
  for (const view of ['inbox', 'unread', 'archived'] as const) {
    const page = await listMessages(database, owner, projectId, { view, cursor: null });
    expect(page.messages.map((message) => message.id)).toEqual(expected[view]);
    expect(page.counts).toEqual({ unread: 1, read: 1, archived: 1 });
  }
});

test('pages through messages received in the same second without gaps or repeats', async () => {
  const { projectId, owner } = await seedProject();
  const ids: string[] = [];
  for (let index = 0; index < 55; index += 1) {
    ids.push(await seedMessage(projectId, { status: index % 2 ? 'read' : 'unread', createdAt: index < 53 ? 2000 : 1000 }));
  }

  const seen: string[] = [];
  const sizes: number[] = [];
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof listMessages>> = await listMessages(database, owner, projectId, {
      view: 'inbox', cursor: cursor === null ? null : parseInboxCursor(cursor),
    });
    sizes.push(page.messages.length);
    seen.push(...page.messages.map((message) => message.id));
    cursor = page.nextCursor;
  } while (cursor !== null && sizes.length < 10);

  expect(sizes).toEqual([25, 25, 5]);
  expect(new Set(seen).size).toBe(55);
  expect([...seen].sort()).toEqual([...ids].sort());
});

test('reports no next page when a page is exactly full', async () => {
  const { projectId, owner } = await seedProject();
  for (let index = 0; index < 25; index += 1) await seedMessage(projectId);

  const page = await listMessages(database, owner, projectId, firstPage);
  expect(page.messages).toHaveLength(25);
  expect(page.nextCursor).toBeNull();
});

test('applies each action only from its source statuses', async () => {
  const { projectId, owner } = await seedProject();
  const cases: [MessageStatus, MessageAction, MessageStatus][] = [
    ['unread', 'mark_read', 'read'], ['read', 'mark_read', 'read'], ['archived', 'mark_read', 'archived'],
    ['unread', 'archive', 'archived'], ['read', 'archive', 'archived'], ['archived', 'archive', 'archived'],
    ['unread', 'restore', 'unread'], ['read', 'restore', 'read'], ['archived', 'restore', 'read'],
  ];
  for (const [from, action, to] of cases) {
    const id = await seedMessage(projectId, { status: from });
    expect(await applyMessageAction(database, owner, projectId, id, action)).toEqual({ id, status: to });
    expect(await storedStatus(id)).toBe(to);
  }
});

test('lets unreadable messages be listed, archived and deleted without exposing them', async () => {
  const { projectId, owner } = await seedProject();
  const id = await seedMessage(projectId, { payload: { secret: 'texto-crudo' } });

  const page = await listMessages(database, owner, projectId, firstPage);
  const detail = await getMessage(database, owner, projectId, id);
  expect(page.messages[0].content).toBeNull();
  expect(detail.content).toBeNull();
  expect(JSON.stringify([page, detail])).not.toContain('texto-crudo');

  await applyMessageAction(database, owner, projectId, id, 'archive');
  await deleteMessage(database, owner, projectId, id);
  await expect(deleteMessage(database, owner, projectId, id)).rejects.toMatchObject(DENIED);
});

test.describe('private routes in the local Worker', () => {
  const list = '/api/projects/project-1/messages';
  const item = `${list}/message-1`;

  test('require a session', async ({ request, baseURL }) => {
    const headers = { Origin: baseURL! };
    const responses = [
      await request.get(list),
      await request.get(item),
      await request.patch(item, { headers, data: { action: 'archive' } }),
      await request.delete(item, { headers }),
    ];
    for (const response of responses) {
      expect(response.status()).toBe(401);
      expect(response.headers()['cache-control']).toContain('no-store');
    }
  });

  test('reject mutations without an origin', async ({ request }) => {
    for (const response of [await request.patch(item, { data: { action: 'archive' } }), await request.delete(item)]) {
      expect(response.status()).toBe(403);
      expect(await response.json()).toMatchObject({ error: 'origin_rejected' });
    }
  });
});
