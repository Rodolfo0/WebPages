import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTemporaryD1 } from '../../../../shared/testing/temporary-d1';
import { createPortfolioTemplate } from '../../domain/portfolio-template';
import { createProjectWithOwner } from '../../server/create-project';
import { parseUpdateProjectInput } from '../../domain/project';
import { getProjectDraft, updateProject } from '../../server/manage-projects';

/** Slug rules that only a real database can prove: uniqueness under concurrency and atomicity. */

const user = { id: 'subject-1', email: 'owner@example.test' };
let database: D1Database;
let dispose: (() => Promise<void>) | undefined;

beforeAll(async () => {
  ({ database, dispose } = await createTemporaryD1());
  await database.prepare('INSERT INTO users (id, auth_subject, email) VALUES (?, ?, ?)').bind('user-1', user.id, user.email).run();
});

afterAll(async () => {
  await dispose?.();
});

const create = async (slug: string) => (await createProjectWithOwner(database, user, { name: 'Ana', slug })).projectId;
const outcome = (result: PromiseSettledResult<unknown>) => (
  result.status === 'fulfilled' ? 'ok' : (result.reason as { code: string }).code
);

async function slugs(projectId: string) {
  const row = await database.prepare(`
    SELECT slug AS "column", json_extract(draft_document_json, '$.site.slug') AS "document" FROM projects WHERE id = ?
  `).bind(projectId).first<{ column: string; document: string }>();
  return [row?.column, row?.document];
}

describe('uniqueness', () => {
  it('lets a single project take a slug when several are created at once', async () => {
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => create('mismo')));
    expect(results.map(outcome).sort()).toEqual(['ok', ...Array<string>(7).fill('project_slug_conflict')]);
    const row = await database.prepare("SELECT count(*) AS total FROM projects WHERE slug = 'mismo'").first();
    expect(row).toEqual({ total: 1 });
  });

  it('lets a single project take a slug when several are renamed at once', async () => {
    const ids = [await create('uno'), await create('dos'), await create('tres')];
    const results = await Promise.allSettled(ids.map((id) => updateProject(database, user, id, { slug: 'disputado' })));
    expect(results.map(outcome).sort()).toEqual(['ok', 'project_slug_conflict', 'project_slug_conflict']);
  });

  it('treats differently written slugs as the same one', async () => {
    await create('Ana Torres');
    await expect(create('ána  TORRES')).rejects.toMatchObject({ code: 'project_slug_conflict' });
  });

  it('frees the previous slug after a rename', async () => {
    const id = await create('antiguo');
    await updateProject(database, user, id, { slug: 'renovado' });
    await expect(create('antiguo')).resolves.toEqual(expect.any(String));
  });
});

describe('updates that resend the slug', () => {
  const revision = async (id: string) => (await getProjectDraft(database, user, id)).project.draftRevision;
  /** A project whose slug was chosen before the word became reserved. */
  async function reservedBefore(slug: string) {
    const id = await create(`previo-${slug}`);
    await database.prepare("UPDATE projects SET slug = ?, draft_document_json = json_set(draft_document_json, '$.site.slug', ?) WHERE id = ?")
      .bind(slug, slug, id).run();
    return id;
  }

  it('saves the name of a project that already had a word now reserved', async () => {
    const id = await reservedBefore('help');
    const result = await updateProject(database, user, id, parseUpdateProjectInput({ name: 'Centro de ayuda', slug: 'help' }));
    expect(result).toMatchObject({ name: 'Centro de ayuda', slug: 'help' });
    expect(await slugs(id)).toEqual(['help', 'help']);
  });

  it('still refuses to take a reserved word, leaving the project untouched', async () => {
    const id = await create('sin-reservar');
    await expect(updateProject(database, user, id, parseUpdateProjectInput({ name: 'Otro', slug: 'API' })))
      .rejects.toMatchObject({ code: 'project_invalid', message: 'Ese slug está reservado. Elige otro.' });
    expect(await slugs(id)).toEqual(['sin-reservar', 'sin-reservar']);
    expect((await getProjectDraft(database, user, id)).project.name).toBe('Ana');
  });

  it('refuses a reserved word together with a draft', async () => {
    const id = await create('sin-reservar-2');
    const draftDocument = createPortfolioTemplate('Ana', 'sin-reservar-2');
    await expect(updateProject(database, user, id, { slug: 'www', draftDocument, draftRevision: 0 }))
      .rejects.toMatchObject({ code: 'project_invalid' });
    expect(await revision(id)).toBe(0);
  });

  it('does not reveal a project to someone who cannot update it', async () => {
    const id = await reservedBefore('status');
    const outsider = { id: 'subject-unknown', email: 'x@example.test' };
    for (const slug of ['status', 'mail', 'libre']) {
      await expect(updateProject(database, outsider, id, { slug })).rejects.toMatchObject({ code: 'project_access_denied' });
    }
  });

  it('advances the draft revision only when the slug changes', async () => {
    const id = await create('revision');
    await updateProject(database, user, id, { name: 'Otra', slug: 'revision' });
    expect(await revision(id)).toBe(0);
    await updateProject(database, user, id, { slug: 'revision-nueva' });
    expect(await revision(id)).toBe(1);
  });

  it('applies a slug typed over a stale copy of the project', async () => {
    const id = await create('viejo');
    await updateProject(database, user, id, { slug: 'cambiado-en-otra-pestana' });
    expect(await updateProject(database, user, id, { name: 'Ana', slug: 'viejo' })).toMatchObject({ slug: 'viejo' });
    expect(await slugs(id)).toEqual(['viejo', 'viejo']);
  });
});

describe('slug of the draft document', () => {
  const draft = (slug: string) => createPortfolioTemplate('Ana', slug);

  it('changes together with the project', async () => {
    const id = await create('juntos');
    await updateProject(database, user, id, { slug: 'juntos-nuevo' });
    expect(await slugs(id)).toEqual(['juntos-nuevo', 'juntos-nuevo']);
  });

  it.each(['otro-sitio', 'api'])('ignores the slug "%s" sent in a draft', async (slug) => {
    const id = await create(`borrador-${slug}`);
    await updateProject(database, user, id, { draftDocument: draft(slug), draftRevision: 0 });
    expect(await slugs(id)).toEqual([`borrador-${slug}`, `borrador-${slug}`]);
  });

  it('takes the new slug when both are sent together', async () => {
    const id = await create('ambos');
    await updateProject(database, user, id, { slug: 'ambos-nuevo', draftDocument: draft('viejo'), draftRevision: 0 });
    expect(await slugs(id)).toEqual(['ambos-nuevo', 'ambos-nuevo']);
  });

  it.each(['Mi_Sitio', '-ana', 'ana-', 'ana--b', 'ñandú'])('keeps the project editable when its row has the malformed slug "%s"', async (malformed) => {
    const id = await create(`fila-${Math.random().toString(36).slice(2)}`);
    await database.prepare('UPDATE projects SET slug = ? WHERE id = ?').bind(malformed, id).run();
    await updateProject(database, user, id, { draftDocument: draft('valido'), draftRevision: 0 });
    expect((await getProjectDraft(database, user, id)).draftDocument.site.slug).toBe('valido');
  });

  it('stores the rest of the draft untouched', async () => {
    const id = await create('intacto');
    const document = draft('intacto');
    document.site.title = 'Título con "comillas", \\barras\\, ñ, 日本 y 👩‍👩‍👧';
    await updateProject(database, user, id, { draftDocument: document, draftRevision: 0 });
    const row = await database.prepare('SELECT draft_document_json AS json FROM projects WHERE id = ?').bind(id).first<{ json: string }>();
    expect(JSON.parse(row!.json)).toEqual(document);
  });
});
