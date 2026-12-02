import { isSlug } from '../../../shared/slug';
import { managedPathPrefix } from './site-address';

/** The active published snapshot of a project. It never carries the draft. */
export type PublishedSite = {
  projectId: string;
  siteVersionId: string;
  document: Record<string, unknown>;
};

export type SiteSearchParams = Record<string, string | string[] | undefined>;

/**
 * Path to redirect to when a slug is valid except for its case, or null when there is nothing to
 * correct. The destination is built from a validated slug, so it can never leave `/s/`, and keeps
 * the query string of the request.
 */
export function canonicalSitePath(slug: string, searchParams: SiteSearchParams = {}) {
  const lowered = slug.toLowerCase();
  if (lowered === slug || !isSlug(lowered)) return null;

  const query = new URLSearchParams();
  for (const [name, values] of Object.entries(searchParams)) {
    for (const value of [values ?? []].flat()) query.append(name, value);
  }
  const path = managedPathPrefix(lowered);
  return query.size > 0 ? `${path}?${query}` : path;
}

/** Title stored in the snapshot. Snapshots are immutable, so it is read structurally. */
export function publishedSiteTitle({ document }: Pick<PublishedSite, 'document'>) {
  const { site } = document;
  if (site === null || typeof site !== 'object' || !('title' in site)) return 'Sitio publicado';
  return typeof site.title === 'string' && site.title.trim() ? site.title : 'Sitio publicado';
}
