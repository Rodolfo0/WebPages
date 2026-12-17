import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureAuthUserIsLocal } from '../../../auth/server/local-user';
import { createSupabaseServerClient } from '../../../auth/server/supabase-server';
import { handleDeleteAsset, handleListAssets, handleRenameAsset, handleUploadAsset } from '../../server';

vi.mock('../../../auth/server/local-user', () => ({ ensureAuthUserIsLocal: vi.fn() }));
vi.mock('../../../auth/server/supabase-server', () => ({ createSupabaseServerClient: vi.fn() }));

const getUser = vi.fn();
/** Any read of the database fails the test: a rejected session must not reach D1. */
const DB = new Proxy({}, { get: () => { throw new Error('D1 was used without a valid session'); } }) as D1Database;
const ORIGIN = 'https://app.example.test';

function request(method: string, init: RequestInit = {}) {
  return new Request(`${ORIGIN}/api/projects/p1/assets`, { method, headers: { Origin: ORIGIN }, ...init });
}

function upload() {
  const form = new FormData();
  form.append('file', new File(['x'], 'foto.png', { type: 'image/png' }));
  return request('POST', { body: form });
}

const routes: [string, () => Response | Promise<Response>][] = [
  ['GET /api/projects/:id/assets', () => handleListAssets(request('GET'), { DB }, 'p1')],
  ['POST /api/projects/:id/assets', () => handleUploadAsset(upload(), { DB }, 'p1')],
  ['PATCH /api/projects/:id/assets/:assetId', () => handleRenameAsset(request('PATCH', {
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: 'otra.png' }),
  }), { DB }, 'p1', 'a1')],
  ['DELETE /api/projects/:id/assets/:assetId', () => handleDeleteAsset(request('DELETE'), { DB }, 'p1', 'a1')],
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

describe('private asset routes without a valid session', () => {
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
