import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePublishedSite } from '../../server';

function fakeDatabase(first: () => Promise<unknown>) {
  const prepare = vi.fn(() => ({ bind: () => ({ first }) }));
  return { database: { prepare } as unknown as D1Database, prepare };
}

const row = (documentJson: string) => fakeDatabase(async () => ({ projectId: 'p1', siteVersionId: 'v1', documentJson })).database;

describe('resolvePublishedSite', () => {
  const log = vi.spyOn(console, 'error');
  beforeEach(() => { log.mockReset(); log.mockImplementation(() => undefined); });
  afterEach(() => vi.clearAllMocks());

  it('returns the parsed snapshot', async () => {
    expect(await resolvePublishedSite(row('{"site":{"title":"Ana"}}'), 'ana')).toEqual({
      projectId: 'p1', siteVersionId: 'v1', document: { site: { title: 'Ana' } },
    });
  });

  it.each(['', 'Ana', 'ana torres', '../api', "' OR 1=1 --", 'a'.repeat(64)])('does not query for the malformed slug %j', async (slug) => {
    const { database, prepare } = fakeDatabase(async () => null);
    expect(await resolvePublishedSite(database, slug)).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('resolves reserved words, so extending the list never hides an existing site', async () => {
    expect(await resolvePublishedSite(row('{}'), 'help')).toMatchObject({ projectId: 'p1' });
  });

  it.each(['', '{"site":', 'null', '[]', '"texto"', '5'])('treats the unreadable snapshot %j as missing', async (json) => {
    expect(await resolvePublishedSite(row(json), 'ana')).toBeNull();
    // Operators must be able to tell it from an unknown slug, without logging any content.
    expect(log.mock.calls).toEqual([['published_snapshot_unreadable', { projectId: 'p1', siteVersionId: 'v1' }]]);
  });

  it('never selects the draft', async () => {
    const { database, prepare } = fakeDatabase(async () => null);
    expect(await resolvePublishedSite(database, 'ana')).toBeNull();
    expect(log).not.toHaveBeenCalled();
    expect(prepare).toHaveBeenCalledWith(expect.not.stringContaining('draft'));
  });

  it('does not disguise a database failure as a missing site', async () => {
    const { database } = fakeDatabase(async () => { throw new Error('D1_ERROR'); });
    await expect(resolvePublishedSite(database, 'ana')).rejects.toThrow('D1_ERROR');
  });
});
