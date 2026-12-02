import { isSlug } from '../../../shared/slug';
import type { PublishedSite } from '../domain/published-site';
import {
  addressCandidates,
  managedPathPrefix,
  normalizeHostname,
  pagePathWithin,
  type SiteAddress,
  type SiteAddressKind,
} from '../domain/site-address';

/** A published site together with the address that led to it. */
export type ResolvedSite = PublishedSite & {
  address: SiteAddress;
  /** Path of the requested page inside the site, starting with `/`. */
  pagePath: string;
};

/** Where a request arrived. A `URL` fits as is. */
export type SiteLocation = {
  hostname: string | null;
  pathname: string;
};

type ResolvedRow = {
  kind: SiteAddressKind;
  hostname: string | null;
  pathPrefix: string;
  isPrimary: number;
  projectId: string;
  status: string;
  siteVersionId: string | null;
  documentJson: string | null;
};

/**
 * Resolves a public slug to the active snapshot of its project, through its managed address
 * `/s/<slug>`. A malformed slug resolves to null without reaching D1.
 */
export async function resolvePublishedSite(database: D1Database, slug: string): Promise<PublishedSite | null> {
  if (!isSlug(slug)) return null;

  const site = await resolvePublishedSiteAt(database, { hostname: null, pathname: managedPathPrefix(slug) });
  return site && { projectId: site.projectId, siteVersionId: site.siteVersionId, document: site.document };
}

/**
 * Resolves a hostname and a path to the active snapshot of the project served there.
 *
 * The address is chosen first and only then its project is checked, so a longer prefix that is not
 * published hides the site of a shorter one instead of falling back to it:
 *
 * 1. A verified custom domain of that hostname, the longest matching prefix first.
 * 2. Otherwise, `/s/<slug>`, but only on hosts without verified custom domains: a custom domain
 *    serves its own sites and never the managed ones.
 *
 * Only the snapshot referenced by `published_version_id` is read, never the draft, and the project
 * must not be archived. A missing address, an unpublished or archived project and an unreadable
 * snapshot all resolve to null, so callers answer the same way for each of them. A database failure
 * is thrown instead: it must not be presented as a site that does not exist. An unreadable snapshot
 * is a live site that stopped working, so it is logged, with ids and no content.
 */
export async function resolvePublishedSiteAt(database: D1Database, location: SiteLocation): Promise<ResolvedSite | null> {
  const hostname = normalizeHostname(location.hostname);
  const { prefixes, managedPrefix } = addressCandidates(location.pathname);
  if (!hostname && !managedPrefix) return null;

  const row = await database.prepare(`
    SELECT
      matched.kind AS "kind",
      matched.hostname AS "hostname",
      matched.path_prefix AS "pathPrefix",
      matched.is_primary AS "isPrimary",
      project.id AS "projectId",
      project.status AS "status",
      version.id AS "siteVersionId",
      version.document_json AS "documentJson"
    FROM (
      SELECT project_id, kind, hostname, path_prefix, is_primary, 0 AS rank
      FROM site_addresses
      WHERE hostname = ? AND verification_status = 'verified'
        AND path_prefix IN (${prefixes.map(() => '?').join(', ')})
      UNION ALL
      SELECT project_id, kind, hostname, path_prefix, is_primary, 1 AS rank
      FROM site_addresses
      WHERE hostname IS NULL AND path_prefix = ?
        AND NOT EXISTS (
          SELECT 1 FROM site_addresses AS custom
          WHERE custom.hostname = ? AND custom.verification_status = 'verified'
        )
    ) AS matched
    INNER JOIN projects AS project ON project.id = matched.project_id
    LEFT JOIN site_versions AS version
      ON version.id = project.published_version_id
      AND version.project_id = project.id
    ORDER BY matched.rank, length(matched.path_prefix) DESC
    LIMIT 1
  `).bind(hostname, ...prefixes, managedPrefix, hostname).first<ResolvedRow>();
  if (!row || row.status === 'archived' || !row.siteVersionId) return null;

  const { projectId, siteVersionId } = row;
  const document = parseSnapshot(row.documentJson ?? '');
  if (!document) {
    console.error('published_snapshot_unreadable', { projectId, siteVersionId });
    return null;
  }
  return {
    projectId,
    siteVersionId,
    document,
    address: {
      kind: row.kind,
      hostname: row.hostname,
      pathPrefix: row.pathPrefix,
      isPrimary: Boolean(row.isPrimary),
    },
    pagePath: pagePathWithin(row.pathPrefix, location.pathname),
  };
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
