import { isSlug } from '../../../shared/slug';

/** The active published snapshot of a project. It never carries the draft. */
export type PublishedSite = {
  projectId: string;
  siteVersionId: string;
  document: Record<string, unknown>;
};

/**
 * Path to redirect to when a slug is valid except for its case, or null when there is nothing to
 * correct. The destination is built from a validated slug, so it can never leave `/s/`.
 */
export function canonicalSitePath(slug: string) {
  const lowered = slug.toLowerCase();
  return lowered !== slug && isSlug(lowered) ? `/s/${lowered}` : null;
}

/** Title stored in the snapshot. Snapshots are immutable, so it is read structurally. */
export function publishedSiteTitle({ document }: Pick<PublishedSite, 'document'>) {
  const { site } = document;
  if (site === null || typeof site !== 'object' || !('title' in site)) return 'Sitio publicado';
  return typeof site.title === 'string' && site.title.trim() ? site.title : 'Sitio publicado';
}
