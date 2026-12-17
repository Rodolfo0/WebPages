import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureAuthUserIsLocal } from '../../../auth/server/local-user';
import { createSupabaseServerClient } from '../../../auth/server/supabase-server';
import {
  handleCreateProject,
  handleDeleteProject,
  handleGetProject,
  handleListProjects,
  handlePublishProject,
  handleUnpublishProject,
  handleUpdateProject,
} from '../../server';

vi.mock('../../../auth/server/local-user', () => ({ ensureAuthUserIsLocal: vi.fn() }));
vi.mock('../../../auth/server/supabase-server', () => ({ createSupabaseServerClient: vi.fn() }));

const getUser = vi.fn();
/** Any read of the database fails the test: a rejected session must not reach D1. */
const DB = new Proxy({}, { get: () => { throw new Error('D1 was used without a valid session'); } }) as D1Database;
const ORIGIN = 'https://app.example.test';

function request(method: string, body?: unknown) {
  return new Request(`${ORIGIN}/api/projects/p1`, {
    method,
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const routes: [string, () => Promise<Response>][] = [
  ['GET /api/projects', () => handleListProjects(request('GET'), { DB })],
  ['POST /api/projects', () => handleCreateProject(request('POST', { name: 'Ana', slug: 'ana' }), { DB })],
  ['GET /api/projects/:id', () => handleGetProject(request('GET'), { DB }, 'p1')],
  ['PATCH /api/projects/:id', () => handleUpdateProject(request('PATCH', { name: 'Ana' }), { DB }, 'p1')],
  ['DELETE /api/projects/:id', () => handleDeleteProject(request('DELETE'), { DB }, 'p1')],
  ['POST /api/projects/:id/publish', () => handlePublishProject(request('POST', { draftRevision: 0 }), { DB }, 'p1')],
  ['DELETE /api/projects/:id/publish', () => handleUnpublishProject(request('DELETE'), { DB }, 'p1')],
];

const sessions: [string, unknown, string][] = [
  ['absent', { name: 'AuthSessionMissingError' }, 'authentication_required'],
  ['invalid', { name: 'AuthApiError', code: 'bad_jwt', status: 403 }, 'session_invalid'],
  ['expired', { name: 'AuthApiError', code: 'session_expired', status: 400 }, 'session_expired'],
];

beforeEach(() => {
  getUser.mockReset();
  vi.mocked(ensureAuthUserIsLocal).mockReset();
  vi.mocked(createSupabaseServerClient).mockReset().mockReturnValue({
    client: { auth: { getUser, signOut: vi.fn().mockResolvedValue({ error: null }) } },
    applyAuthResponse: (response: Response) => response,
  } as unknown as ReturnType<typeof createSupabaseServerClient>);
});

describe('private project routes without a valid session', () => {
  describe.each(sessions)('with an %s session', (_session, error, code) => {
    it.each(routes)('%s answers 401 without reaching D1', async (_route, call) => {
      getUser.mockResolvedValue({ data: { user: null }, error });
      const response = await call();

      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ error: code });
      expect(ensureAuthUserIsLocal).not.toHaveBeenCalled();
    });
  });
});
