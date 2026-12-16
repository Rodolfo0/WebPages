import { and, eq, inArray } from 'drizzle-orm';
import { createDb } from '../../../database/d1/client';
import { assets, projects } from '../../../database/d1/schema';
import type { AuthUser } from '../../auth';
import { portfolioBlockRegistry, toBlockSchemaRegistry } from '../../blocks';
import { collectSiteDocumentAssetIds, createSiteDocumentSchema } from '../../site-document';
import { projectAccessDenied, ProjectAccessError } from '../domain/access';
import { ProjectInputError } from '../domain/project';
import { projectPermissionPredicate } from './access';
import { ProjectDraftConflictError, ProjectManagementError } from './manage-projects';

const blockRegistry = toBlockSchemaRegistry(portfolioBlockRegistry);
const siteDocumentSchema = createSiteDocumentSchema(blockRegistry);

function permissionExists(projectRef: string) {
  return `EXISTS (
    SELECT 1
    FROM project_members AS member
    INNER JOIN users AS local_user ON local_user.id = member.user_id
    INNER JOIN project_roles AS role
      ON role.id = member.role_id AND role.project_id = member.project_id
    WHERE member.project_id = ${projectRef}.id
      AND local_user.auth_subject = ?
      AND member.status = 'active'
      AND (
        role.kind = 'system_owner'
        OR EXISTS (
          SELECT 1 FROM project_role_permissions AS permission
          WHERE permission.project_id = member.project_id
            AND permission.role_id = role.id
            AND permission.permission_code = 'publication:publish'
        )
      )
  )`;
}

/** Validates and publishes the persisted draft as an immutable snapshot. */
export async function publishProject(
  database: D1Database,
  authUser: AuthUser,
  projectId: string,
  expectedDraftRevision: number,
) {
  if (!projectId.trim()) throw projectAccessDenied();
  if (!Number.isSafeInteger(expectedDraftRevision) || expectedDraftRevision < 0) {
    throw new ProjectInputError('La revisión del borrador no es válida.');
  }

  try {
    const db = createDb(database);
    const [project] = await db
      .select({
        id: projects.id,
        slug: projects.slug,
        status: projects.status,
        draftRevision: projects.draftRevision,
        draftDocumentJson: projects.draftDocumentJson,
      })
      .from(projects)
      .where(and(
        eq(projects.id, projectId),
        projectPermissionPredicate(authUser.id, projectId, 'publication:publish'),
      ))
      .limit(1);

    if (!project) throw projectAccessDenied();
    if (project.status === 'archived') {
      throw new ProjectInputError('No se puede publicar un proyecto archivado.');
    }
    if (project.draftRevision !== expectedDraftRevision) throw new ProjectDraftConflictError();

    let draftInput: unknown;
    try {
      draftInput = JSON.parse(project.draftDocumentJson) as unknown;
    } catch {
      throw new ProjectInputError('El borrador guardado no contiene un documento válido.');
    }

    const parsedDraft = siteDocumentSchema.safeParse(draftInput);
    if (!parsedDraft.success) {
      throw new ProjectInputError(parsedDraft.error.issues[0]?.message ?? 'El borrador no se puede publicar.');
    }

    // The project slug is authoritative; older drafts may still contain a different value.
    const normalizedDraft = siteDocumentSchema.safeParse({
      ...parsedDraft.data,
      site: { ...parsedDraft.data.site, slug: project.slug },
    });
    if (!normalizedDraft.success) {
      throw new ProjectInputError(normalizedDraft.error.issues[0]?.message ?? 'El borrador no se puede publicar.');
    }

    const document = normalizedDraft.data;
    let referencedAssetIds: string[];
    try {
      referencedAssetIds = collectSiteDocumentAssetIds(blockRegistry, document);
    } catch {
      throw new ProjectInputError('El borrador contiene referencias de imágenes no válidas.');
    }

    if (referencedAssetIds.length > 0) {
      const referencedAssets = await db
        .select({ id: assets.id })
        .from(assets)
        .where(and(
          eq(assets.projectId, projectId),
          inArray(assets.id, referencedAssetIds),
        ));
      if (referencedAssets.length !== referencedAssetIds.length) {
        throw new ProjectInputError('El borrador usa imágenes que ya no pertenecen a este proyecto.');
      }
    }

    const siteVersionId = crypto.randomUUID();
    const publishedAt = Date.now();
    const documentJson = JSON.stringify(document);
    const assetIdsJson = JSON.stringify(referencedAssetIds);

    // D1 batches are transactional. The matching revision and permission are checked on both
    // statements so a changed draft or revoked permission cannot activate a stale snapshot.
    const results = await database.batch([
      database.prepare(`
        INSERT INTO site_versions (
          id, project_id, document_json, referenced_asset_ids_json, document_version, published_at
        )
        SELECT ?, project.id, ?, ?, ?, ?
        FROM projects AS project
        WHERE project.id = ?
          AND project.draft_revision = ?
          AND project.status <> 'archived'
          AND ${permissionExists('project')}
      `).bind(
        siteVersionId,
        documentJson,
        assetIdsJson,
        document.version,
        publishedAt,
        projectId,
        expectedDraftRevision,
        authUser.id,
      ),
      database.prepare(`
        UPDATE projects
        SET published_version_id = ?, status = 'published', updated_at = ?
        WHERE id = ?
          AND draft_revision = ?
          AND status <> 'archived'
          AND ${permissionExists('projects')}
          AND EXISTS (
            SELECT 1 FROM site_versions AS version
            WHERE version.id = ? AND version.project_id = projects.id
          )
      `).bind(
        siteVersionId,
        publishedAt,
        projectId,
        expectedDraftRevision,
        authUser.id,
        siteVersionId,
      ),
    ]);

    if ((results[0]?.meta?.changes ?? 0) !== 1 || (results[1]?.meta?.changes ?? 0) !== 1) {
      throw new ProjectDraftConflictError();
    }

    return { id: projectId, status: 'published' as const, siteVersionId, publishedAt };
  } catch (error) {
    if (
      error instanceof ProjectAccessError
      || error instanceof ProjectInputError
      || error instanceof ProjectDraftConflictError
      || error instanceof ProjectManagementError
    ) throw error;
    throw new ProjectManagementError();
  }
}

/**
 * Takes the published site down: the project stops pointing at a snapshot, so its public page,
 * public assets and forms answer as if it had never been published. The snapshots and the draft are
 * kept, and publishing again creates a new snapshot.
 */
export async function unpublishProject(database: D1Database, authUser: AuthUser, projectId: string) {
  if (!projectId.trim()) throw projectAccessDenied();

  try {
    const db = createDb(database);
    const [project] = await db
      .select({ id: projects.id, publishedVersionId: projects.publishedVersionId })
      .from(projects)
      .where(and(
        eq(projects.id, projectId),
        projectPermissionPredicate(authUser.id, projectId, 'publication:publish'),
      ))
      .limit(1);

    if (!project) throw projectAccessDenied();
    if (!project.publishedVersionId) throw new ProjectInputError('El sitio no está publicado.');

    const result = await database.prepare(`
      UPDATE projects
      SET published_version_id = NULL,
        status = CASE WHEN status = 'archived' THEN 'archived' ELSE 'draft' END,
        updated_at = ?
      WHERE id = ?
        AND published_version_id IS NOT NULL
        AND ${permissionExists('projects')}
    `).bind(Date.now(), projectId, authUser.id).run();

    // Another request took it down first: the outcome the person asked for already holds.
    if ((result.meta?.changes ?? 0) === 0) {
      const [current] = await db
        .select({ publishedVersionId: projects.publishedVersionId })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      if (current?.publishedVersionId) throw new ProjectManagementError();
    }

    return { id: projectId, published: false as const };
  } catch (error) {
    if (
      error instanceof ProjectAccessError
      || error instanceof ProjectInputError
      || error instanceof ProjectManagementError
    ) throw error;
    throw new ProjectManagementError();
  }
}
