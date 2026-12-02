import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createTemporaryD1 } from '../../../../shared/testing/temporary-d1';
import { resolvePublishedSite, resolvePublishedSiteAt } from '../../server';

/** Publishing (Issue 21) does not exist yet, so published snapshots are inserted directly. */

let database: D1Database;
let dispose: (() => Promise<void>) | undefined;

test.beforeAll(async () => {
  ({ database, dispose } = await createTemporaryD1());
});

test.afterAll(async () => {
  await dispose?.();
});

const run = (sql: string, ...values: unknown[]) => database.prepare(sql).bind(...values).run();
const documentWith = (title: string) => JSON.stringify({ version: 1, site: { title } });

async function publish(projectId: string, title: string) {
  const versionId = randomUUID();
  await run(
    'INSERT INTO site_versions (id, project_id, document_json, document_version, published_at) VALUES (?, ?, ?, 1, ?)',
    versionId, projectId, documentWith(title), Date.now(),
  );
  await run('UPDATE projects SET published_version_id = ? WHERE id = ?', versionId, projectId);
  return versionId;
}

async function seedProject(options: { published?: boolean; status?: 'draft' | 'published' | 'archived' } = {}) {
  const userId = randomUUID();
  const projectId = randomUUID();
  const slug = `sitio-${projectId.slice(0, 8)}`;
  await run('INSERT INTO users (id, auth_subject, email) VALUES (?, ?, ?)', userId, `subject-${userId}`, `${userId}@example.test`);
  await run(
    'INSERT INTO projects (id, created_by, name, slug, status, draft_document_json) VALUES (?, ?, ?, ?, ?, ?)',
    projectId, userId, 'Portafolio', slug, options.status ?? 'published', documentWith('Borrador'),
  );
  const versionId = options.published === false ? null : await publish(projectId, `Publicado ${slug}`);
  return { projectId, slug, versionId };
}

test('opens the site of each slug and never another one', async () => {
  for (const { projectId, slug, versionId } of [await seedProject(), await seedProject()]) {
    expect(await resolvePublishedSite(database, slug)).toEqual({
      projectId, siteVersionId: versionId, document: { version: 1, site: { title: `Publicado ${slug}` } },
    });
  }
});

test('answers the same for missing, unpublished and archived projects', async () => {
  const unpublished = await seedProject({ published: false });
  const archived = await seedProject({ status: 'archived' });
  for (const slug of [unpublished.slug, archived.slug, 'no-existe']) {
    expect(await resolvePublishedSite(database, slug)).toBeNull();
  }
});

test('follows the slug of the project and forgets the previous one', async () => {
  const { projectId, slug } = await seedProject();
  await run('UPDATE projects SET slug = ? WHERE id = ?', `${slug}-nuevo`, projectId);

  expect(await resolvePublishedSite(database, slug)).toBeNull();
  expect(await resolvePublishedSite(database, `${slug}-nuevo`)).toMatchObject({ projectId });
});

test('serves the active snapshot, whatever happens to the draft', async () => {
  const { projectId, slug, versionId } = await seedProject();
  await run('UPDATE projects SET draft_document_json = ? WHERE id = ?', documentWith('Cambio sin publicar'), projectId);
  expect(await resolvePublishedSite(database, slug)).toMatchObject({ siteVersionId: versionId, document: { site: { title: `Publicado ${slug}` } } });

  const next = await publish(projectId, 'Segunda versión');
  expect(await resolvePublishedSite(database, slug)).toMatchObject({ siteVersionId: next, document: { site: { title: 'Segunda versión' } } });
});

const managedAddresses = async (projectId: string) => (await database.prepare(`
  SELECT kind, hostname, path_prefix AS "pathPrefix", verification_status AS "verificationStatus", is_primary AS "isPrimary"
  FROM site_addresses WHERE project_id = ?
`).bind(projectId).all()).results;

function addDomain(projectId: string, hostname: string, pathPrefix: string, verificationStatus = 'verified') {
  return run(
    `INSERT INTO site_addresses (id, project_id, kind, hostname, path_prefix, verification_status)
     VALUES (?, ?, 'custom_domain', ?, ?, ?)`,
    randomUUID(), projectId, hostname, pathPrefix, verificationStatus,
  );
}

const domain = () => `${randomUUID().slice(0, 8)}.example.test`;

test.describe('managed addresses', () => {
  test('follow the slug of their project for its whole life', async () => {
    const { projectId, slug } = await seedProject();
    expect(await managedAddresses(projectId)).toEqual([
      { kind: 'managed_path', hostname: null, pathPrefix: `/s/${slug}`, verificationStatus: 'verified', isPrimary: 1 },
    ]);

    await run('UPDATE projects SET slug = ? WHERE id = ?', `${slug}-nuevo`, projectId);
    expect(await managedAddresses(projectId)).toMatchObject([{ pathPrefix: `/s/${slug}-nuevo` }]);

    await run('DELETE FROM projects WHERE id = ?', projectId);
    expect(await managedAddresses(projectId)).toEqual([]);
  });

  test('cannot be detached, moved or duplicated', async () => {
    const { projectId, slug } = await seedProject();
    const other = await seedProject();
    const attempts = [
      ["DELETE FROM site_addresses WHERE project_id = ? AND kind = 'managed_path'", projectId],
      ["UPDATE site_addresses SET path_prefix = '/s/otro-sitio' WHERE project_id = ? AND kind = 'managed_path'", projectId],
      ["UPDATE site_addresses SET project_id = ? WHERE project_id = ? AND kind = 'managed_path'", other.projectId, projectId],
      [`INSERT INTO site_addresses (id, project_id, kind, path_prefix, verification_status) VALUES ('${randomUUID()}', ?, 'managed_path', '/s/segundo', 'verified')`, projectId],
    ] as const;
    for (const [sql, ...values] of attempts) {
      await expect(run(sql, ...values)).rejects.toThrow(/managed site address follows its project|UNIQUE constraint failed/);
    }
    expect(await managedAddresses(projectId)).toMatchObject([{ pathPrefix: `/s/${slug}` }]);
  });

  test('resolve through the generic resolver on any host without custom domains', async () => {
    const { projectId, slug, versionId } = await seedProject();
    for (const hostname of [null, 'localhost', domain()]) {
      expect(await resolvePublishedSiteAt(database, { hostname, pathname: `/s/${slug}/blog` })).toMatchObject({
        projectId, siteVersionId: versionId, address: { kind: 'managed_path', pathPrefix: `/s/${slug}` }, pagePath: '/blog',
      });
    }
  });
});

test.describe('custom domains', () => {
  test('serve the longest verified prefix of their hostname', async () => {
    const host = domain();
    const root = await seedProject();
    const portfolio = await seedProject();
    await addDomain(root.projectId, host, '/');
    await addDomain(portfolio.projectId, host, '/portafolio');

    const at = (pathname: string) => resolvePublishedSiteAt(database, { hostname: host.toUpperCase(), pathname });
    expect(await at('/')).toMatchObject({ projectId: root.projectId, pagePath: '/', address: { hostname: host, pathPrefix: '/' } });
    expect(await at('/contacto')).toMatchObject({ projectId: root.projectId, pagePath: '/contacto' });
    expect(await at('/portafolio')).toMatchObject({ projectId: portfolio.projectId, pagePath: '/' });
    expect(await at('/portafolio/proyectos/uno')).toMatchObject({ projectId: portfolio.projectId, pagePath: '/proyectos/uno' });
    expect(await at('/portafolio-2')).toMatchObject({ projectId: root.projectId, pagePath: '/portafolio-2' });
  });

  test('never serve managed addresses', async () => {
    const host = domain();
    const owner = await seedProject();
    const stranger = await seedProject();
    await addDomain(owner.projectId, host, '/portafolio');

    expect(await resolvePublishedSiteAt(database, { hostname: host, pathname: `/s/${stranger.slug}` })).toBeNull();
    expect(await resolvePublishedSiteAt(database, { hostname: null, pathname: `/s/${stranger.slug}` })).toMatchObject({
      projectId: stranger.projectId,
    });
  });

  test('are ignored until verified', async () => {
    for (const status of ['pending', 'failed']) {
      const host = domain();
      const { projectId, slug } = await seedProject();
      await addDomain(projectId, host, '/', status);
      expect(await resolvePublishedSiteAt(database, { hostname: host, pathname: '/' })).toBeNull();
      // Until then the host behaves as any other: only managed addresses resolve on it.
      expect(await resolvePublishedSiteAt(database, { hostname: host, pathname: `/s/${slug}` })).toMatchObject({ projectId });
    }
  });

  test('do not fall back to a shorter prefix when the longer one is not available', async () => {
    const host = domain();
    const root = await seedProject();
    const unpublished = await seedProject({ published: false });
    const archived = await seedProject({ status: 'archived' });
    await addDomain(root.projectId, host, '/');
    await addDomain(unpublished.projectId, host, '/borrador');
    await addDomain(archived.projectId, host, '/archivo');

    for (const pathname of ['/borrador', '/borrador/uno', '/archivo']) {
      expect(await resolvePublishedSiteAt(database, { hostname: host, pathname })).toBeNull();
    }
  });

  test('cannot be claimed twice nor have two primary addresses per project', async () => {
    const host = domain();
    const first = await seedProject();
    const second = await seedProject();
    await addDomain(first.projectId, host, '/');

    await expect(addDomain(second.projectId, host, '/')).rejects.toThrow(/UNIQUE constraint failed/);
    await expect(run(
      `INSERT INTO site_addresses (id, project_id, kind, hostname, path_prefix, is_primary) VALUES (?, ?, 'custom_domain', ?, '/', 1)`,
      randomUUID(), second.projectId, domain(),
    )).rejects.toThrow(/UNIQUE constraint failed/);
  });

  test('must be stored normalized', async () => {
    const { projectId } = await seedProject();
    const invalid: [string | null, string][] = [
      ['MiSitio.com', '/'],
      ['localhost', '/'],
      ['misitio.com.', '/'],
      ['.misitio.com', '/'],
      ['mi_sitio.com', '/'],
      [null, '/'],
      [domain(), ''],
      [domain(), 'portafolio'],
      [domain(), '/portafolio/'],
      [domain(), '/Portafolio'],
      [domain(), '//portafolio'],
    ];
    for (const [hostname, pathPrefix] of invalid) {
      await expect(run(
        `INSERT INTO site_addresses (id, project_id, kind, hostname, path_prefix) VALUES (?, ?, 'custom_domain', ?, ?)`,
        randomUUID(), projectId, hostname, pathPrefix,
      )).rejects.toThrow(/CHECK constraint failed/);
    }
  });
});

test.describe('public route in the local Worker', () => {
  // Only slugs that never reach D1: the local development database may have no tables.
  test('answers a malformed slug with a 404 page that is not indexed', async ({ request }) => {
    for (const slug of ['No_Valido', '-ana', 'mi%20sitio', '%C3%A1na']) {
      const response = await request.get(`/s/${slug}`, { maxRedirects: 0 });
      expect(response.status()).toBe(404);
      const html = await response.text();
      expect(html).toContain('<title>Página no disponible</title>');
      expect(html).not.toContain('Acceso a tu cuenta');
      expect(html).toContain('noindex');
    }
  });

  test('redirects uppercase slugs permanently', async ({ request }) => {
    const response = await request.get('/s/Mi-Sitio', { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(new URL(response.headers().location, 'http://local.test').pathname).toBe('/s/mi-sitio');

    const withQuery = await request.get('/s/Mi-Sitio?utm_source=mail&tag=x&tag=y', { maxRedirects: 0 });
    expect(withQuery.status()).toBe(308);
    const { pathname, search } = new URL(withQuery.headers().location, 'http://local.test');
    expect(pathname + search).toBe('/s/mi-sitio?utm_source=mail&tag=x&tag=y');
  });
});
