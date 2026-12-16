import { and, desc, eq, exists, or, sql } from 'drizzle-orm';
import { createDb } from '../../../database/d1/client';
import {
  projectMembers,
  projectRolePermissions,
  projectRoles,
  projects,
  assets,
  users,
} from '../../../database/d1/schema';
import { findMissingContentImageAltPaths, populateMissingContentImageAlt, portfolioBlockRegistry, toBlockSchemaRegistry } from '../../blocks';
import type { AuthUser } from '../../auth';
import { createSiteDocumentSchema } from '../../site-document';
import { projectAccessDenied, ProjectAccessError } from '../domain/access';
import { ProjectSlugConflictError } from './create-project';
import { isReservedProjectSlug, ProjectInputError, reservedSlugError } from '../domain/project';
import { projectPermissionPredicate } from './access';

const projectDocumentSchema = createSiteDocumentSchema(toBlockSchemaRegistry(portfolioBlockRegistry));

/** SQL version of `SLUG_PATTERN`, for the slug stored in the row. */
const wellFormedSlug = sql`(${projects.slug} NOT GLOB '*[^a-z0-9-]*'
  AND ${projects.slug} NOT LIKE '-%' AND ${projects.slug} NOT LIKE '%-' AND ${projects.slug} NOT LIKE '%--%')`;

export class ProjectManagementError extends Error {
  readonly code = 'project_management_unavailable';
  readonly status = 503;

  constructor() {
    super('No se pudo completar la operación del proyecto. Inténtalo de nuevo.');
    this.name = 'ProjectManagementError';
  }
}

/**
 * The draft was saved by another tab or person after the client loaded its base revision.
 * Rejecting the write keeps an older copy from overwriting a newer one.
 */
export class ProjectDraftConflictError extends Error {
  readonly code = 'project_draft_conflict';
  readonly status = 409;

  constructor() {
    super('Hay una versión más reciente del borrador guardada desde otra pestaña o sesión.');
    this.name = 'ProjectDraftConflictError';
  }
}

export async function listProjects(database: D1Database, authUser: AuthUser) {
  try {
    const db = createDb(database);
    const canRead = exists(
      db.select({ permissionCode: projectRolePermissions.permissionCode })
        .from(projectRolePermissions)
        .where(and(
          eq(projectRolePermissions.projectId, projectMembers.projectId),
          eq(projectRolePermissions.roleId, projectRoles.id),
          eq(projectRolePermissions.permissionCode, 'project:read'),
        )),
    );

    const rows = await db
      .select({
        id: projects.id,
        name: projects.name,
        slug: projects.slug,
        status: projects.status,
        hasDraft: sql<number>`CASE WHEN length(trim(${projects.draftDocumentJson})) > 0 THEN 1 ELSE 0 END`,
        hasPublished: sql<number>`CASE WHEN ${projects.publishedVersionId} IS NOT NULL THEN 1 ELSE 0 END`,
        draftRevision: projects.draftRevision,
        canEdit: sql<number>`CASE
          WHEN ${projectRoles.kind} = 'system_owner'
            OR EXISTS (
              SELECT 1 FROM project_role_permissions AS edit_permission
              WHERE edit_permission.project_id = ${projects.id}
                AND edit_permission.role_id = ${projectRoles.id}
                AND edit_permission.permission_code = 'project:update'
            )
          THEN 1 ELSE 0 END`,
        canDelete: sql<number>`CASE
          WHEN ${projectRoles.kind} = 'system_owner'
            OR EXISTS (
              SELECT 1 FROM project_role_permissions AS delete_permission
              WHERE delete_permission.project_id = ${projects.id}
                AND delete_permission.role_id = ${projectRoles.id}
                AND delete_permission.permission_code = 'project:delete'
            )
          THEN 1 ELSE 0 END`,
        canPublish: sql<number>`CASE
          WHEN ${projectRoles.kind} = 'system_owner'
            OR EXISTS (
              SELECT 1 FROM project_role_permissions AS publish_permission
              WHERE publish_permission.project_id = ${projects.id}
                AND publish_permission.role_id = ${projectRoles.id}
                AND publish_permission.permission_code = 'publication:publish'
            )
          THEN 1 ELSE 0 END`,
        canReadMessages: sql<number>`CASE
          WHEN ${projectRoles.kind} = 'system_owner'
            OR EXISTS (
              SELECT 1 FROM project_role_permissions AS messages_permission
              WHERE messages_permission.project_id = ${projects.id}
                AND messages_permission.role_id = ${projectRoles.id}
                AND messages_permission.permission_code = 'messages:read'
            )
          THEN 1 ELSE 0 END`,
        updatedAt: projects.updatedAt,
      })
      .from(projects)
      .innerJoin(projectMembers, and(
        eq(projectMembers.projectId, projects.id),
        eq(projectMembers.status, 'active'),
      ))
      .innerJoin(users, and(
        eq(users.id, projectMembers.userId),
        eq(users.authSubject, authUser.id),
      ))
      .innerJoin(projectRoles, and(
        eq(projectRoles.id, projectMembers.roleId),
        eq(projectRoles.projectId, projectMembers.projectId),
      ))
      .where(or(eq(projectRoles.kind, 'system_owner'), canRead))
      .orderBy(desc(projects.updatedAt), projects.name);

    return rows.map((project) => ({
      ...project,
      hasDraft: project.hasDraft === 1,
      hasPublished: project.hasPublished === 1,
      canEdit: project.canEdit === 1,
      canDelete: project.canDelete === 1,
      canPublish: project.canPublish === 1,
      canReadMessages: project.canReadMessages === 1,
    }));
  } catch {
    throw new ProjectManagementError();
  }
}

/**
 * Reads a project's validated draft for the editor. The project:read permission is checked in
 * the same query as the draft read; canEdit is returned as UI state, while every later mutation
 * must still enforce project:update on the server.
 */
export async function getProjectDraft(
  database: D1Database,
  authUser: AuthUser,
  projectId: string,
) {
  if (typeof projectId !== 'string' || !projectId.trim()) throw projectAccessDenied();

  try {
    const db = createDb(database);
    const [row] = await db
      .select({
        id: projects.id,
        name: projects.name,
        slug: projects.slug,
        status: projects.status,
        updatedAt: projects.updatedAt,
        draftRevision: projects.draftRevision,
        draftDocumentJson: projects.draftDocumentJson,
        canEdit: sql<number>`CASE WHEN ${projectPermissionPredicate(
          authUser.id,
          projectId,
          'project:update',
        )} THEN 1 ELSE 0 END`,
        canPublish: sql<number>`CASE WHEN ${projectPermissionPredicate(
          authUser.id,
          projectId,
          'publication:publish',
        )} THEN 1 ELSE 0 END`,
      })
      .from(projects)
      .where(and(
        eq(projects.id, projectId),
        projectPermissionPredicate(authUser.id, projectId, 'project:read'),
      ))
      .limit(1);

    if (!row) throw projectAccessDenied();

    const rawDraft = JSON.parse(row.draftDocumentJson) as unknown;
    const missingAltPaths = findMissingContentImageAltPaths(rawDraft);
    const draftDocument = missingAltPaths.length > 0
      ? populateMissingContentImageAlt(rawDraft, new Map((await db.select({ id: assets.id, filename: assets.filename })
        .from(assets)
        .where(eq(assets.projectId, projectId)))
        .map((asset) => [asset.id, asset.filename])))
      : rawDraft;

    return {
      project: {
        id: row.id,
        name: row.name,
        slug: row.slug,
        status: row.status,
        updatedAt: row.updatedAt,
        draftRevision: row.draftRevision,
        canEdit: row.canEdit === 1,
        canPublish: row.canPublish === 1,
      },
      draftDocument: projectDocumentSchema.parse(draftDocument),
    };
  } catch (error) {
    if (error instanceof ProjectAccessError) throw error;
    throw new ProjectManagementError();
  }
}

export async function updateProject(
  database: D1Database,
  authUser: AuthUser,
  projectId: string,
  details: { name?: string; slug?: string; draftDocument?: unknown; draftRevision?: number },
) {
  if (typeof projectId !== 'string' || !projectId.trim()) throw projectAccessDenied();

  try {
    const db = createDb(database);
    let validatedDraft;
    let baseDraftRevision: number | undefined;
    if (details.draftDocument !== undefined) {
      const missingImageAltPaths = findMissingContentImageAltPaths(details.draftDocument);
      if (missingImageAltPaths.length > 0) {
        throw new ProjectInputError('Cada imagen de contenido debe tener texto alternativo antes de guardar el borrador.');
      }
      const parsedDraft = projectDocumentSchema.safeParse(details.draftDocument);
      if (!parsedDraft.success) {
        throw new ProjectInputError(parsedDraft.error.issues[0]?.message ?? 'El borrador contiene valores inválidos.');
      }
      validatedDraft = parsedDraft.data;
    }

    const nextValues: Record<string, unknown> = { updatedAt: new Date() };
    if (details.name !== undefined) nextValues.name = details.name;
    if (details.slug !== undefined) nextValues.slug = details.slug;
    if (details.slug !== undefined) {
      // Resending the current slug must not touch the draft nor advance its revision.
      nextValues.draftDocumentJson = sql<string>`CASE WHEN ${projects.slug} = ${details.slug}
        THEN ${projects.draftDocumentJson}
        ELSE json_set(${projects.draftDocumentJson}, '$.site.slug', ${details.slug}) END`;
      nextValues.draftRevision = sql<number>`${projects.draftRevision} + (${projects.slug} <> ${details.slug})`;
    }
    if (validatedDraft !== undefined) {
      if (details.draftRevision === undefined) {
        throw new ProjectInputError('Envía el borrador junto con la revisión sobre la que se editó.');
      }
      baseDraftRevision = details.draftRevision;
      // The server owns `site.slug`: whatever the client sent is replaced by the project's slug in
      // the same statement, so the column and the document can never disagree. A malformed column,
      // which only a manual insert can create, is not copied: the draft would no longer load.
      const slug = details.slug
        ?? sql`CASE WHEN ${wellFormedSlug} THEN ${projects.slug} ELSE ${validatedDraft.site.slug} END`;
      nextValues.draftDocumentJson = sql<string>`json_set(${JSON.stringify(validatedDraft)}, '$.site.slug', ${slug})`;
      // Every write that changes draft_document_json advances the revision, so a client that
      // edited an older copy is rejected instead of overwriting it.
      nextValues.draftRevision = sql<number>`${projects.draftRevision} + 1`;
    }

    const [updated] = await db
      .update(projects)
      .set(nextValues)
      .where(and(
        eq(projects.id, projectId),
        details.slug === undefined
          ? sql`1 = 1`
          : sql`NOT EXISTS (
              SELECT 1 FROM projects AS conflicting
              WHERE conflicting.slug = ${details.slug}
                AND conflicting.id <> ${projectId}
            )`,
        // A reserved word can be kept by the project that already has it, but not taken.
        details.slug !== undefined && isReservedProjectSlug(details.slug)
          ? eq(projects.slug, details.slug)
          : sql`1 = 1`,
        baseDraftRevision === undefined
          ? sql`1 = 1`
          : eq(projects.draftRevision, baseDraftRevision),
        projectPermissionPredicate(authUser.id, projectId, 'project:update'),
      ))
      .returning({
        id: projects.id,
        name: projects.name,
        slug: projects.slug,
        updatedAt: projects.updatedAt,
        draftRevision: projects.draftRevision,
      });

    if (updated) return updated;

    const [accessibleProject] = await db
      .select({ id: projects.id, slug: projects.slug, draftRevision: projects.draftRevision })
      .from(projects)
      .where(and(
        eq(projects.id, projectId),
        projectPermissionPredicate(authUser.id, projectId, 'project:update'),
      ))
      .limit(1);

    if (!accessibleProject) throw projectAccessDenied();
    if (details.slug !== undefined && isReservedProjectSlug(details.slug) && accessibleProject.slug !== details.slug) {
      throw reservedSlugError();
    }
    if (baseDraftRevision !== undefined && accessibleProject.draftRevision !== baseDraftRevision) {
      throw new ProjectDraftConflictError();
    }
    if (details.slug !== undefined) throw new ProjectSlugConflictError();
    throw new ProjectManagementError();
  } catch (error) {
    if (
      error instanceof ProjectAccessError
      || error instanceof ProjectSlugConflictError
      || error instanceof ProjectDraftConflictError
      || error instanceof ProjectInputError
    ) throw error;
    if (isProjectSlugConstraintError(error)) throw new ProjectSlugConflictError();
    throw new ProjectManagementError();
  }
}

export async function deleteProject(
  database: D1Database,
  authUser: AuthUser,
  projectId: string,
) {
  if (typeof projectId !== 'string' || !projectId.trim()) throw projectAccessDenied();

  try {
    const db = createDb(database);
    const [deleted] = await db
      .delete(projects)
      .where(and(
        eq(projects.id, projectId),
        projectPermissionPredicate(authUser.id, projectId, 'project:delete'),
      ))
      .returning({ id: projects.id });

    if (!deleted) throw projectAccessDenied();
    return { deleted: true } as const;
  } catch (error) {
    if (error instanceof ProjectAccessError) throw error;
    throw new ProjectManagementError();
  }
}

function isProjectSlugConstraintError(error: unknown) {
  return error instanceof Error
    && /projects_slug_uidx|projects\.slug|site_addresses_managed_path_uidx/i.test(error.message);
}

