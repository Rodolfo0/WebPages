import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authErrorResponse } from '../../../auth/server/http';
import { AuthError } from '../../../auth/domain/auth';
import { withAuthUser } from '../../../auth/server';
import { projectAccessDenied } from '../../../projects/domain/access';
import { applyMessageAction, deleteMessage, getMessage, listMessages } from '../../server/inbox';
import {
  handleDeleteMessage,
  handleGetMessage,
  handleListMessages,
  handleUpdateMessage,
} from '../../server/inbox-handlers';

vi.mock('../../../auth/server', () => ({ withAuthUser: vi.fn() }));
vi.mock('../../server/inbox', () => ({
  applyMessageAction: vi.fn(),
  deleteMessage: vi.fn(),
  getMessage: vi.fn(),
  listMessages: vi.fn(),
}));

const ORIGIN = 'https://app.example.test';
const BASE = `${ORIGIN}/api/projects/project-1/messages`;
const bindings = { DB: {} as D1Database };
const user = { id: 'subject-1', email: 'owner@example.test' };

const list = (query = '') => handleListMessages(new Request(`${BASE}${query}`), bindings, 'project-1');
const open = () => handleGetMessage(new Request(`${BASE}/message-1`), bindings, 'project-1', 'message-1');
const patch = (init: { body?: string; origin?: string | null; type?: string } = {}) => {
  const headers = new Headers({ 'Content-Type': init.type ?? 'application/json' });
  const origin = init.origin === undefined ? ORIGIN : init.origin;
  if (origin) headers.set('Origin', origin);
  return handleUpdateMessage(
    new Request(`${BASE}/message-1`, { method: 'PATCH', headers, body: init.body ?? '{"action":"archive"}' }),
    bindings, 'project-1', 'message-1',
  );
};
const remove = (origin: string | null = ORIGIN) => handleDeleteMessage(
  new Request(`${BASE}/message-1`, { method: 'DELETE', headers: origin ? { Origin: origin } : {} }),
  bindings, 'project-1', 'message-1',
);

beforeEach(() => {
  vi.mocked(withAuthUser).mockImplementation(async (_request, _bindings, respond) => respond(user));
});

describe('inbox handlers', () => {
  it('passes the authenticated user and the validated view and cursor', async () => {
    const page = { project: { name: 'P' }, canManage: true, counts: { unread: 0, read: 0, archived: 0 }, messages: [], nextCursor: null };
    vi.mocked(listMessages).mockResolvedValue(page);

    const response = await list('?view=unread&cursor=5000_abc');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(page);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(listMessages).toHaveBeenCalledWith(bindings.DB, user, 'project-1', {
      view: 'unread', cursor: { createdAt: 5000, id: 'abc' },
    });
  });

  it('rejects unknown views and cursors before querying', async () => {
    for (const query of ['?view=all', '?cursor=', '?cursor=abc']) {
      const response = await list(query);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: 'message_request_invalid' });
    }
    expect(listMessages).not.toHaveBeenCalled();
  });

  it('requires a session for every operation', async () => {
    vi.mocked(withAuthUser).mockImplementation(async () => authErrorResponse(
      new AuthError('authentication_required', 401, 'Inicia sesión para continuar.'),
    ));
    for (const response of [await list(), await open(), await patch(), await remove()]) {
      expect(response.status).toBe(401);
    }
    for (const operation of [listMessages, getMessage, applyMessageAction, deleteMessage]) {
      expect(operation).not.toHaveBeenCalled();
    }
  });

  it('rejects mutations without the application origin before resolving the session', async () => {
    for (const origin of [null, 'https://evil.example.test']) {
      for (const response of [await patch({ origin }), await remove(origin)]) {
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ error: 'origin_rejected' });
      }
    }
    expect(withAuthUser).not.toHaveBeenCalled();
  });

  it('validates the action body', async () => {
    const cases = [
      [{ type: 'text/plain' }, 415, 'unsupported_media_type'],
      [{ body: 'x'.repeat(1025) }, 413, 'payload_too_large'],
      [{ body: '{"action":' }, 400, 'message_request_invalid'],
      [{ body: '{"action":"origin_rejected"}' }, 400, 'message_request_invalid'],
      [{ body: '{"status":"read"}' }, 400, 'message_request_invalid'],
    ] as const;
    for (const [init, status, error] of cases) {
      const response = await patch(init);
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ error });
    }
    expect(applyMessageAction).not.toHaveBeenCalled();
  });

  it('applies actions and deletions', async () => {
    vi.mocked(applyMessageAction).mockResolvedValue({ id: 'message-1', status: 'archived' });
    vi.mocked(deleteMessage).mockResolvedValue({ deleted: true });

    expect(await (await patch()).json()).toEqual({ message: { id: 'message-1', status: 'archived' } });
    expect(applyMessageAction).toHaveBeenCalledWith(bindings.DB, user, 'project-1', 'message-1', 'archive');
    expect(await (await remove()).json()).toEqual({ deleted: true });
  });

  it('answers every denial with the same 404', async () => {
    for (const operation of [listMessages, getMessage, applyMessageAction, deleteMessage]) {
      vi.mocked(operation).mockRejectedValue(projectAccessDenied());
    }
    const bodies = [];
    for (const response of [await list(), await open(), await patch(), await remove()]) {
      expect(response.status).toBe(404);
      bodies.push(await response.text());
    }
    expect(new Set(bodies).size).toBe(1);
  });

  it('hides the detail of unexpected failures', async () => {
    for (const operation of [listMessages, getMessage, applyMessageAction, deleteMessage]) {
      vi.mocked(operation).mockRejectedValue(new Error('D1_ERROR: payload ana@example.test'));
    }
    for (const response of [await list(), await open(), await patch(), await remove()]) {
      expect(response.status).toBe(503);
      const body = await response.text();
      expect(body).toContain('messages_unavailable');
      expect(body).not.toContain('ana@example.test');
    }
    expect((await handleGetMessage(new Request(BASE), {}, 'project-1', 'message-1')).status).toBe(503);
  });
});
