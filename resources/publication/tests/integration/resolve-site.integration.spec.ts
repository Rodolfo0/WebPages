import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createTemporaryD1 } from '../../../../shared/testing/temporary-d1';
import { resolvePublishedSite } from '../../server';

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
