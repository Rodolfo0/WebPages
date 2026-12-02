import { isSlug } from '../../../shared/slug';
import type { SITE_ADDRESS_KINDS } from '../../../database/d1/schema';

export type SiteAddressKind = typeof SITE_ADDRESS_KINDS[number];

/** The address a request matched. A null hostname is the host of the application. */
export type SiteAddress = {
  kind: SiteAddressKind;
  hostname: string | null;
  pathPrefix: string;
  isPrimary: boolean;
};

/** Root of the managed addresses: `/s/<slug>` on the host of the application. */
export const MANAGED_PATH_ROOT = '/s';

/**
 * Deepest path prefix a custom domain may use, in segments. Resolution only looks this deep, so a
 * long request path costs the same lookup as a short one.
 */
export const SITE_ADDRESS_MAX_PREFIX_SEGMENTS = 3;

const HOSTNAME_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function managedPathPrefix(slug: string) {
  return `${MANAGED_PATH_ROOT}/${slug}`;
}

/**
 * Lowercases a request hostname and drops the trailing dot of a fully qualified name. Anything that
 * is not a DNS name (an IP address, `localhost`, an empty value) is null: no custom domain uses it,
 * so the request can only reach managed addresses.
 */
export function normalizeHostname(value: string | null | undefined) {
  if (!value) return null;
  const hostname = value.trim().toLowerCase().replace(/\.$/, '');
  if (!HOSTNAME_PATTERN.test(hostname) || /^[\d.]+$/.test(hostname)) return null;
  return hostname;
}

export type AddressCandidates = {
  /** Prefixes a custom domain could have registered for this path, `/` first. */
  prefixes: string[];
  /** `/s/<slug>` when the path is inside a managed address, otherwise null. */
  managedPrefix: string | null;
};

/**
 * Lists the prefixes under which `pathname` could be served. Only slug-like segments can belong to
 * a prefix, so `/Mi Sitio` or `/%C3%A1na` stop the list at `/` instead of reaching D1.
 */
export function addressCandidates(pathname: string): AddressCandidates {
  const segments = pathSegments(pathname);
  const prefixes = ['/'];
  for (const segment of segments.slice(0, SITE_ADDRESS_MAX_PREFIX_SEGMENTS)) {
    if (!isSlug(segment)) break;
    prefixes.push(`${prefixes.length === 1 ? '' : prefixes.at(-1)}/${segment}`);
  }

  const [root, slug] = segments;
  const managedPrefix = `/${root}` === MANAGED_PATH_ROOT && slug !== undefined && isSlug(slug)
    ? managedPathPrefix(slug)
    : null;
  return { prefixes, managedPrefix };
}

/** Path of the page inside the site: what follows the prefix, always starting with `/`. */
export function pagePathWithin(pathPrefix: string, pathname: string) {
  const prefixLength = pathPrefix === '/' ? 0 : pathSegments(pathPrefix).length;
  return `/${pathSegments(pathname).slice(prefixLength).join('/')}`;
}

function pathSegments(pathname: string) {
  return pathname.split('/').filter((segment) => segment !== '');
}
