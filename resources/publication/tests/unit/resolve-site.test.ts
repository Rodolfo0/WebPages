import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePublishedSite, resolvePublishedSiteAt } from '../../server';

function fakeDatabase(first: () => Promise<unknown>) {
  const prepare = vi.fn(() => ({ bind: () => ({ first }) }));
  return { database: { prepare } as unknown as D1Database, prepare };
}

const row = (documentJson: string) => fakeDatabase(async () => ({
  kind: 'managed_path', hostname: null, pathPrefix: '/s/ana', isPrimary: 1,
  projectId: 'p1', status: 'published', siteVersionId: 'v1', documentJson,
})).database;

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

describe('resolvePublishedSiteAt', () => {
  const log = vi.spyOn(console, 'error');
  beforeEach(() => { log.mockReset(); log.mockImplementation(() => undefined); });
  afterEach(() => vi.clearAllMocks());

  function recordingDatabase(result: unknown) {
    const bind = vi.fn((...values: unknown[]) => ({ values, first: async () => result }));
    const prepare = vi.fn((sql: string) => ({ sql, bind }));
    return { database: { prepare } as unknown as D1Database, prepare, bind };
  }

  const matched = (overrides: Record<string, unknown> = {}) => ({
    kind: 'custom_domain',
    hostname: 'misitio.com',
    pathPrefix: '/portafolio',
    isPrimary: 1,
    projectId: 'p1',
    status: 'published',
    siteVersionId: 'v1',
    documentJson: '{"site":{"title":"Ana"}}',
    ...overrides,
  });

  it('returns the snapshot with the address that matched and the page inside it', async () => {
    const { database } = recordingDatabase(matched());
    expect(await resolvePublishedSiteAt(database, new URL('https://MiSitio.com/portafolio/blog/uno'))).toEqual({
      projectId: 'p1',
      siteVersionId: 'v1',
      document: { site: { title: 'Ana' } },
      address: { kind: 'custom_domain', hostname: 'misitio.com', pathPrefix: '/portafolio', isPrimary: true },
      pagePath: '/blog/uno',
    });
  });

  it('binds the normalized hostname, every candidate prefix and the managed prefix', async () => {
    const { database, prepare, bind } = recordingDatabase(null);
    await resolvePublishedSiteAt(database, { hostname: 'MiSitio.com.', pathname: '/s/ana/blog' });

    expect(bind).toHaveBeenCalledWith('misitio.com', '/', '/s', '/s/ana', '/s/ana/blog', '/s/ana', 'misitio.com');
    expect(prepare.mock.calls[0][0]).toContain('IN (?, ?, ?, ?)');
  });

  it('only looks for managed addresses on hosts that cannot be custom domains', async () => {
    const { database, bind } = recordingDatabase(null);
    await resolvePublishedSiteAt(database, { hostname: 'localhost', pathname: '/s/ana' });
    expect(bind).toHaveBeenCalledWith(null, '/', '/s', '/s/ana', '/s/ana', null);
  });

  it('does not query when no address can match', async () => {
    const { database, prepare } = recordingDatabase(null);
    expect(await resolvePublishedSiteAt(database, { hostname: 'localhost', pathname: '/app/projects' })).toBeNull();
    expect(await resolvePublishedSiteAt(database, { hostname: null, pathname: '/s/Ana' })).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  it.each([
    ['an archived project', { status: 'archived' }],
    ['an unpublished project', { siteVersionId: null, documentJson: null }],
  ])('treats the address of %s as missing, without falling back to a shorter one', async (_case, overrides) => {
    const { database } = recordingDatabase(matched(overrides));
    expect(await resolvePublishedSiteAt(database, { hostname: 'misitio.com', pathname: '/portafolio' })).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  it('chooses the address before checking its project', async () => {
    const { database, prepare } = recordingDatabase(null);
    await resolvePublishedSiteAt(database, { hostname: 'misitio.com', pathname: '/' });
    const sql = prepare.mock.calls[0][0];
    expect(sql).not.toMatch(/status\s*<>/);
    expect(sql).toMatch(/ORDER BY matched\.rank, length\(matched\.path_prefix\) DESC\s+LIMIT 1/);
  });
});
