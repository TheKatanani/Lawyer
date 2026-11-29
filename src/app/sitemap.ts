import { MetadataRoute } from 'next';
import { listAllPublishedProjections } from '@/server/repositories/content';
import { getSiteUrl } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = getSiteUrl(undefined, { rejectLocalhost: true });
  const now = new Date();

  // Core Static Routes
  const staticPaths = [
    '',
    '/about',
    '/services',
    '/team',
    '/insights',
    '/contact',
    '/consultation',
    '/terms',
    '/privacy',
  ];

  const entries: MetadataRoute.Sitemap = [];

  for (const path of staticPaths) {
    for (const locale of ['ar', 'en'] as const) {
      entries.push({
        url: `${origin}/${locale}${path}`,
        lastModified: now,
        changeFrequency: path === '' ? 'daily' : 'weekly',
        priority: path === '' ? 1.0 : 0.8,
      });
    }
  }

  // Dynamic Published Entities
  try {
    const projections = await listAllPublishedProjections();
    for (const proj of projections) {
      if (!proj?.slug) continue;
      let subPath = '';
      if (proj.entityType === 'service') subPath = `/services/${proj.slug}`;
      else if (proj.entityType === 'teamMember') subPath = `/team/${proj.slug}`;
      else if (proj.entityType === 'article') subPath = `/insights/${proj.slug}`;

      if (subPath) {
        const parsedDate = proj.publishedAt ? new Date(proj.publishedAt) : now;
        const lastModified = Number.isNaN(parsedDate.getTime()) ? now : parsedDate;
        entries.push({
          url: `${origin}/${proj.locale}${subPath}`,
          lastModified,
          changeFrequency: 'monthly',
          priority: 0.7,
        });
      }
    }
  } catch (err) {
    console.error('[SITEMAP_PROJECTIONS_ERROR]', {
      error: (err as Error)?.message || String(err),
    });
  }

  return entries;
}
