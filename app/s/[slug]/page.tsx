import { env } from 'cloudflare:workers';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { cache } from 'react';
import { formSubmissionEndpoint } from '@/resources/messages';
import { canonicalSitePath, publishedSiteTitle, type SiteSearchParams } from '@/resources/publication';
import { resolvePublishedSite } from '@/resources/publication/server';
import PublishedSiteView, { readPublishedPage } from '@/resources/publication/ui/published-site-view';

// No error.tsx here on purpose: with one, Vinext answers 200 when the database fails.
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
  return site && page ? { title: publishedSiteTitle(site), page } : null;
});

export async function generateMetadata({ params }: SitePageProps): Promise<Metadata> {
  const site = await loadSite((await params).slug);
  // Without a site, the metadata comes from not-found.tsx.
  return site ? { title: site.title, description: null, robots: { index: false } } : {};
}

export default async function SitePage({ params, searchParams }: SitePageProps) {
  const { slug } = await params;
  const canonicalPath = canonicalSitePath(slug, await searchParams);
  if (canonicalPath) permanentRedirect(canonicalPath);

  const site = await loadSite(slug);
  if (!site) notFound();
  return <PublishedSiteView page={site.page} contactFormEndpoint={formSubmissionEndpoint(slug)} />;
}
