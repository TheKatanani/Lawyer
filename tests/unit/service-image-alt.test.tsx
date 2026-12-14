import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ImageSlot } from '@/components/ImageSlot';
import { ServicesPreview } from '@/components/sections/ServicesPreview';
import { SiteImagesProvider } from '@/components/SiteImagesProvider';
import { SiteImagesFields } from '@/components/admin/SiteImagesFields';
import { DEFAULT_CLOUDINARY_URLS, isServiceImageSlot, SITE_IMAGE_KEYS, SITE_IMAGES } from '@/lib/site-images';
import type { ServiceImageAlt } from '@/lib/site-images';
import { buildSeedSettings } from '@/server/db/seed-defaults';
import type { PublicContentProjection } from '@/server/types';

const mocks = vi.hoisted(() => ({ update: vi.fn(async (payload: object) => payload), settings: vi.fn(), services: vi.fn() }));
vi.mock('@/server/auth/session', () => ({ getSessionUser: vi.fn(async () => ({ role: 'super_admin' })) }));
vi.mock('@/server/db/dal', () => ({ updateSiteSettings: mocks.update, appendAuditLog: vi.fn(), getSiteSettings: mocks.settings }));
vi.mock('@/server/utils/revalidate', () => ({ revalidateSiteRoutes: vi.fn() }));
vi.mock('@/server/repositories/content', () => ({
  listPublishedProjections: mocks.services,
  getPublishedProjection: async () => (await mocks.services())[0],
}));
vi.mock('next-intl/server', () => ({ setRequestLocale: vi.fn(), getTranslations: async () => (key: string) => key }));
vi.mock('@/components/seo/BreadcrumbJsonLd', () => ({ BreadcrumbJsonLd: () => null }));
vi.mock('@/components/ui/ScrollReveal', () => ({ ScrollReveal: ({ children }: { children: React.ReactNode }) => children }));
// Retain img and its alt attribute but avoid Next's image optimization setup in unit SSR.
vi.mock('next/image', () => ({ default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} /> }));

import { PUT } from '@/app/api/admin/settings/route';
import Homepage from '@/app/[locale]/page';
import ServicesPage from '@/app/[locale]/services/page';
import ServiceDetailPage from '@/app/[locale]/services/[slug]/page';

const key = 'real-estate-construction';
const src = 'https://res.cloudinary.com/example/image/upload/test-office.webp';
const entry = { src, decorative: false, ar: 'نوافذ المكتب عند الغروب', en: 'Office windows at sunset' } as const;
const settings = { siteImages: { [key]: src }, serviceImageAlts: { [key]: entry } };
const messages = { eyebrow: '', heading: 'Services', description: '', filters: { all: 'All', individual: 'Individual', business: 'Business' }, viewDetails: 'Details' };

const renderSlot = (locale: 'ar' | 'en', url?: string, alt?: ServiceImageAlt) => renderToStaticMarkup(
  <SiteImagesProvider overrides={url ? { [key]: url } : {}} serviceAlts={alt ? { [key]: alt } : {}}>
    <ImageSlot slug={key} locale={locale} />
  </SiteImagesProvider>,
);

function put(payload: object) {
  return PUT(new NextRequest('http://localhost/api/admin/settings', {
    method: 'PUT', body: JSON.stringify(payload), headers: { 'Content-Type': 'application/json' },
  }));
}

describe('service image alternate text', () => {
  it('only adds controls for the 16 service slots', () => {
    expect(SITE_IMAGE_KEYS.filter(isServiceImageSlot)).toHaveLength(16);
  });

  for (const locale of ['ar', 'en'] as const) {
    it(`renders matching ${locale} alt on home/list cards and the shared detail slot`, () => {
      const service = { projectionId: key, slug: key, entityId: key, title: 'Real Estate', summary: '', metadata: {} } as PublicContentProjection;
      for (const headingAs of ['h1', 'h2'] as const) {
        const html = renderToStaticMarkup(
          <SiteImagesProvider overrides={settings.siteImages} serviceAlts={settings.serviceImageAlts}>
            <ServicesPreview locale={locale} initialServices={[service]} headingAs={headingAs} messages={messages} />
          </SiteImagesProvider>,
        );
        expect(html).toContain(`src="${src}" alt="${entry[locale]}"`);
        expect(html).not.toContain(SITE_IMAGES[key].alt[locale]);
      }
      expect(renderSlot(locale, src, entry)).toContain(`src="${src}" alt="${entry[locale]}"`);
    });

    it(`renders the ${locale} homepage, services index and service detail with the configured alt`, async () => {
      mocks.settings.mockResolvedValue({ ...buildSeedSettings(), ...settings });
      mocks.services.mockResolvedValue([
        { projectionId: key, slug: key, entityId: key, title: 'Real Estate', summary: '', blocks: [], seo: {}, metadata: {} },
      ]);
      const params = { locale, slug: key };
      for (const renderPage of [Homepage, ServicesPage, ServiceDetailPage]) {
        const page = await renderPage({ params });
        const html = renderToStaticMarkup(
          <SiteImagesProvider overrides={settings.siteImages} serviceAlts={settings.serviceImageAlts}>
            {page}
          </SiteImagesProvider>,
        );
        expect(html).toContain(`src="${src}" alt="${entry[locale]}"`);
      }
    });

    it(`keeps ${locale} stock alt and suppresses stale, legacy or decorative alt`, () => {
      expect(renderSlot(locale)).toContain(`alt="${SITE_IMAGES[key].alt[locale]}"`);
      expect(renderSlot(locale, DEFAULT_CLOUDINARY_URLS[key])).toContain(`alt="${SITE_IMAGES[key].alt[locale]}"`);
      expect(renderSlot(locale, src)).toContain('alt=""');
      expect(renderSlot(locale, src, { ...entry, src: `${src}?different` })).toContain('alt=""');
      expect(renderSlot(locale, src, { src, decorative: true })).toContain('alt=""');
    });
  }

  it('shows bilingual fields and an explicit decorative choice for an overridden service', () => {
    const html = renderToStaticMarkup(<SiteImagesFields settings={{ ...buildSeedSettings(), ...settings }} setSettings={vi.fn()} uploadImageFile={vi.fn()} />);
    expect(html).toContain('النص البديل لقارئ الشاشة');
    expect(html).toContain('English alt text');
    expect(html).toContain(entry.ar);
    expect(html).toContain(entry.en);
    expect(html).toContain('value="decorative"');
  });

  it('passes bilingual and decorative settings through the existing route and accepts URL-only legacy updates', async () => {
    expect((await put(settings)).status).toBe(200);
    expect(mocks.update).toHaveBeenLastCalledWith(settings);
    const decorative = { siteImages: settings.siteImages, serviceImageAlts: { [key]: { src, decorative: true } } };
    expect((await put(decorative)).status).toBe(200);
    expect(mocks.update).toHaveBeenLastCalledWith(decorative);
    expect((await put({ siteImages: settings.siteImages })).status).toBe(200);
  });

  it('rejects half-written descriptions and metadata for non-service slots', async () => {
    mocks.update.mockClear();
    expect((await put({ serviceImageAlts: { [key]: { ...entry, en: ' ' } } })).status).toBe(400);
    expect((await put({ serviceImageAlts: { 'home-hero': entry } })).status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
