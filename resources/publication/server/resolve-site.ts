import { isSlug } from '../../../shared/slug';
import type { PublishedSite } from '../domain/published-site';

/**
 * Resolves a public slug to the active snapshot of its project.
 *
 * Only the snapshot referenced by `published_version_id` is read, never the draft, and the project
 * must not be archived. A missing, unpublished or archived project, a malformed slug and an
 * unreadable snapshot all resolve to null, so callers answer the same way for each of them. A
 * database failure is thrown instead: it must not be presented as a site that does not exist. An
 * unreadable snapshot is a live site that stopped working, so it is logged, with ids and no content.
 */
export async function resolvePublishedSite(database: D1Database, slug: string): Promise<PublishedSite | null> {
  if (!isSlug(slug)) return null;

  const row = await database.prepare(`
    SELECT project.id AS "projectId", version.id AS "siteVersionId", version.document_json AS "documentJson"
    FROM projects AS project
    INNER JOIN site_versions AS version
      ON version.id = project.published_version_id
      AND version.project_id = project.id
    WHERE project.slug = ? AND project.status <> 'archived'
    LIMIT 1
  `).bind(slug).first<{ projectId: string; siteVersionId: string; documentJson: string }>();
  if (!row) return null;

  const { projectId, siteVersionId } = row;
  const document = parseSnapshot(row.documentJson);
  if (!document) {
    console.error('published_snapshot_unreadable', { projectId, siteVersionId });
    return null;
  }
  return { projectId, siteVersionId, document };
}

function parseSnapshot(json: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(json) as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}
