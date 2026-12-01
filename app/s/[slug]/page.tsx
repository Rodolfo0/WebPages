import { env } from 'cloudflare:workers';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { cache } from 'react';
import { canonicalSitePath, publishedSiteTitle, type SiteSearchParams } from '@/resources/publication';
import { resolvePublishedSite } from '@/resources/publication/server';
import SitePlaceholder from '@/resources/publication/ui/site-placeholder';

// No error.tsx here on purpose: with one, Vinext answers 200 when the database fails.
export const dynamic = 'force-dynamic';

type SitePageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SiteSearchParams>;
};

/** Shared by the metadata and the page, so a request reads the snapshot once. */
const loadSite = cache((slug: string) => resolvePublishedSite(env.DB, slug));

export async function generateMetadata({ params }: SitePageProps): Promise<Metadata> {
  const site = await loadSite((await params).slug);
  // Without a site, the metadata comes from not-found.tsx.
  return site ? { title: publishedSiteTitle(site), description: null, robots: { index: false } } : {};
}

export default async function SitePage({ params, searchParams }: SitePageProps) {
  const { slug } = await params;
  const canonicalPath = canonicalSitePath(slug, await searchParams);
  if (canonicalPath) permanentRedirect(canonicalPath);

  const site = await loadSite(slug);
  if (!site) notFound();
  return <SitePlaceholder title={publishedSiteTitle(site)} />;
}
