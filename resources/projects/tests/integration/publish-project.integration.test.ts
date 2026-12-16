import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTemporaryD1 } from '../../../../shared/testing/temporary-d1';
import { portfolioBlockRegistry, toBlockSchemaRegistry } from '../../../blocks';
import { resolvePublishedSite } from '../../../publication/server';
import { createSiteDocumentSchema } from '../../../site-document';
import { createPortfolioTemplate } from '../../domain/portfolio-template';
import { ProjectDraftConflictError, getProjectDraft, updateProject } from '../../server/manage-projects';
import { createProjectWithOwner } from '../../server/create-project';
import { publishProject, unpublishProject } from '../../server/publish-project';
import { ProjectInputError } from '../../domain/project';

const user = { id: 'publisher-subject', email: 'publisher@example.test' };
let database: D1Database;
let dispose: (() => Promise<void>) | undefined;

beforeAll(async () => {
  ({ database, dispose } = await createTemporaryD1());
  await database.prepare('INSERT INTO users (id, auth_subject, email) VALUES (?, ?, ?)')
    .bind('publisher-user', user.id, user.email).run();
});

afterAll(async () => {
  await dispose?.();
});

async function createProject() {
  const slug = `ana-${crypto.randomUUID().slice(0, 8)}`;
  return {
    ...await createProjectWithOwner(database, user, { name: 'Ana Torres', slug }),
    slug,
  };
}

async function projectState(projectId: string) {
  return database.prepare(`
    SELECT status, published_version_id AS "publishedVersionId", draft_revision AS "draftRevision",
      draft_document_json AS "draftDocumentJson"
    FROM projects WHERE id = ?
  `).bind(projectId).first<{
    status: string;
    publishedVersionId: string | null;
    draftRevision: number;
    draftDocumentJson: string;
  }>();
}

describe('publishProject', () => {
  it('publishes a validated immutable snapshot and leaves later edits in the draft', async () => {
    const created = await createProject();
    const first = await publishProject(database, user, created.projectId, 0);
    const stateAfterPublish = await projectState(created.projectId);

    expect(first.status).toBe('published');
    expect(stateAfterPublish).toMatchObject({ status: 'published', publishedVersionId: first.siteVersionId, draftRevision: 0 });
    const firstSnapshot = await database.prepare(`
      SELECT document_json AS "documentJson", referenced_asset_ids_json AS "assetIdsJson", document_version AS "documentVersion"
      FROM site_versions WHERE id = ? AND project_id = ?
    `).bind(first.siteVersionId, created.projectId).first<{
      documentJson: string;
      assetIdsJson: string;
      documentVersion: number;
    }>();
    expect(firstSnapshot).toMatchObject({ assetIdsJson: '[]', documentVersion: 1 });

    const originalPublished = await resolvePublishedSite(database, created.slug);
    expect(originalPublished?.siteVersionId).toBe(first.siteVersionId);
    const originalHeadline = (originalPublished?.document.pages as Array<{ blocks: Array<{ props: { headline: string } }> }>)[0].blocks[0].props.headline;

    await expect(database.prepare('UPDATE site_versions SET document_json = ? WHERE id = ?')
      .bind('{}', first.siteVersionId).run()).rejects.toThrow('published site versions are immutable');

    const draft = await getProjectDraft(database, user, created.projectId);
    const changedDraft = structuredClone(draft.draftDocument);
    changedDraft.pages[0].blocks[0].props.headline = 'Draft after publishing';
    await updateProject(database, user, created.projectId, {
      draftDocument: changedDraft,
      draftRevision: draft.project.draftRevision,
    });

    const stillPublished = await resolvePublishedSite(database, created.slug);
    expect((stillPublished?.document.pages as Array<{ blocks: Array<{ props: { headline: string } }> }>)[0].blocks[0].props.headline)
      .toBe(originalHeadline);
    expect((await getProjectDraft(database, user, created.projectId)).draftDocument.pages[0].blocks[0].props.headline)
      .toBe('Draft after publishing');

    const second = await publishProject(database, user, created.projectId, draft.project.draftRevision + 1);
    expect(second.siteVersionId).not.toBe(first.siteVersionId);
    expect((await resolvePublishedSite(database, created.slug))?.siteVersionId).toBe(second.siteVersionId);
    const versions = await database.prepare('SELECT id FROM site_versions WHERE project_id = ? ORDER BY rowid')
      .bind(created.projectId).all<{ id: string }>();
    expect(versions.results.map((version) => version.id)).toEqual([first.siteVersionId, second.siteVersionId]);
    expect(JSON.parse(firstSnapshot!.documentJson).pages[0].blocks[0].props.headline).toBe(originalHeadline);
  });

  it('rejects incomplete drafts, stale revisions, and foreign assets without creating a snapshot', async () => {
    const created = await createProject();
    await expect(publishProject(database, user, created.projectId, 1)).rejects.toBeInstanceOf(ProjectDraftConflictError);
    await expect(publishProject(database, user, created.projectId, 0.5)).rejects.toBeInstanceOf(ProjectInputError);

    const incomplete = createPortfolioTemplate('Ana Torres', created.slug);
    incomplete.pages = [];
    await database.prepare('UPDATE projects SET draft_document_json = ? WHERE id = ?')
      .bind(JSON.stringify(incomplete), created.projectId).run();
    await expect(publishProject(database, user, created.projectId, 0)).rejects.toBeInstanceOf(ProjectInputError);

    const withMissingAsset = createPortfolioTemplate('Ana Torres', created.slug);
    withMissingAsset.pages[0].blocks[0].props.imageAssetId = 'asset-from-another-project';
    withMissingAsset.pages[0].blocks[0].props.imageAlt = 'Portrait';
    const validMissingAssetDraft = createSiteDocumentSchema(toBlockSchemaRegistry(portfolioBlockRegistry)).parse(withMissingAsset);
    await database.prepare('UPDATE projects SET draft_document_json = ? WHERE id = ?')
      .bind(JSON.stringify(validMissingAssetDraft), created.projectId).run();
    await expect(publishProject(database, user, created.projectId, 0)).rejects.toBeInstanceOf(ProjectInputError);

    const state = await projectState(created.projectId);
    expect(state?.publishedVersionId).toBeNull();
    const versions = await database.prepare('SELECT count(*) AS total FROM site_versions WHERE project_id = ?')
      .bind(created.projectId).first<{ total: number }>();
    expect(versions?.total).toBe(0);
  });

  it('requires the publish permission and refuses archived projects', async () => {
    const created = await createProject();
    await expect(publishProject(database, { id: 'stranger', email: 'stranger@example.test' }, created.projectId, 0))
      .rejects.toMatchObject({ code: 'project_access_denied' });

    await database.prepare("UPDATE projects SET status = 'archived' WHERE id = ?")
      .bind(created.projectId).run();
    await expect(publishProject(database, user, created.projectId, 0)).rejects.toBeInstanceOf(ProjectInputError);
    expect((await projectState(created.projectId))?.publishedVersionId).toBeNull();
  });
});

describe('unpublishProject', () => {
  it('takes the site down, keeps the snapshots and the draft, and allows publishing again', async () => {
    const created = await createProject();
    const first = await publishProject(database, user, created.projectId, 0);

    await expect(unpublishProject(database, user, created.projectId)).resolves.toEqual({ id: created.projectId, published: false });
    expect(await projectState(created.projectId)).toMatchObject({ status: 'draft', publishedVersionId: null, draftRevision: 0 });
    expect(await resolvePublishedSite(database, created.slug)).toBeNull();
    const kept = await database.prepare('SELECT id FROM site_versions WHERE project_id = ?')
      .bind(created.projectId).all<{ id: string }>();
    expect(kept.results.map((version) => version.id)).toEqual([first.siteVersionId]);

    await expect(unpublishProject(database, user, created.projectId)).rejects.toBeInstanceOf(ProjectInputError);

    const again = await publishProject(database, user, created.projectId, 0);
    expect((await resolvePublishedSite(database, created.slug))?.siteVersionId).toBe(again.siteVersionId);
  });

  it('requires the publish permission', async () => {
    const created = await createProject();
    await publishProject(database, user, created.projectId, 0);
    await expect(unpublishProject(database, { id: 'stranger', email: 'stranger@example.test' }, created.projectId))
      .rejects.toMatchObject({ code: 'project_access_denied' });
    expect((await projectState(created.projectId))?.status).toBe('published');
  });
});
