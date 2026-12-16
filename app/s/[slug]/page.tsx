import { env } from 'cloudflare:workers';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, permanentRedirect } from 'next/navigation';
import { cache } from 'react';
import { formSubmissionEndpoint } from '@/resources/messages';
import {
  canonicalSitePath,
  managedSiteUrl,
  publishedSiteDescription,
  publishedSiteTitle,
  type SiteSearchParams,
} from '@/resources/publication';
import { resolvePublishedSite } from '@/resources/publication/server';
import PublishedSiteView, { readPublishedPage } from '@/resources/publication/ui/published-site-view';

// No error.tsx here on purpose: with one, Vinext answers 200 when the database fails.
// `force-dynamic` is also the cache policy: every request reads the active snapshot from D1 and the
// response is sent with `Cache-Control: no-store`, so a new publication is served right away.
export const dynamic = 'force-dynamic';

type SitePageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SiteSearchParams>;
};

/** Shared by the metadata and the page, so a request reads and validates the snapshot once. */
const loadSite = cache(async (slug: string) => {
  const site = await resolvePublishedSite(env.DB, slug);
  // The managed address `/s/<slug>` serves the home page of the site.
  const page = site && readPublishedPage(site, '/');
  if (!site || !page) return null;
  return { title: publishedSiteTitle(site), description: publishedSiteDescription(site), page };
});

export async function generateMetadata({ params }: SitePageProps): Promise<Metadata> {
  const { slug } = await params;
  const site = await loadSite(slug);
  // Without a site, the metadata comes from not-found.tsx.
  if (!site) return {};

  // The managed address is the only one served today, so it is the canonical URL.
  const url = managedSiteUrl((await headers()).get('host'), slug) ?? undefined;
  return {
    title: site.title,
    description: site.description,
    alternates: url ? { canonical: url } : undefined,
    openGraph: {
      type: 'website',
      title: site.title,
      description: site.description ?? undefined,
      url,
      siteName: site.title,
    },
    twitter: { card: 'summary', title: site.title, description: site.description ?? undefined },
  };
}

export default async function SitePage({ params, searchParams }: SitePageProps) {
  const { slug } = await params;
  const canonicalPath = canonicalSitePath(slug, await searchParams);
  if (canonicalPath) permanentRedirect(canonicalPath);

  const site = await loadSite(slug);
  if (!site) notFound();
  return <PublishedSiteView page={site.page} contactFormEndpoint={formSubmissionEndpoint(slug)} />;
}
