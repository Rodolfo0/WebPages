import type { Metadata } from 'next';
import SiteNotFound from '@/resources/publication/ui/site-not-found';

export const metadata: Metadata = { title: 'Página no disponible', description: null };

export default function SiteNotFoundPage() {
  return <SiteNotFound />;
}
