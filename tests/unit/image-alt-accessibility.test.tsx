import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImageSlot } from '@/components/ImageSlot';
import { OptionalImageSlot } from '@/components/OptionalImageSlot';
import { ArticleCover } from '@/components/ArticleCover';
import { TeamPortrait } from '@/components/TeamPortrait';
import { SiteImagesProvider } from '@/components/SiteImagesProvider';
import { ServicesPreview } from '@/components/sections/ServicesPreview';
import {
  DEFAULT_CLOUDINARY_URLS,
  SITE_IMAGES,
  resolveSiteImageAlt,
} from '@/lib/site-images';
import type { PublicContentProjection } from '@/server/types';

const CUSTOM_URL_A =
  'https://res.cloudinary.com/dhgk61npp/image/upload/v1797024459/rma-legal/custom-photo-a.webp';
const CUSTOM_URL_B =
  'https://res.cloudinary.com/dhgk61npp/image/upload/v1797024460/rma-legal/custom-photo-b.webp';

function extractAlts(html: string): string[] {
  return [...html.matchAll(/alt="([^"]*)"/g)].map((m) => m[1]);
}

describe('Image alt accessibility across slots, cards, details, articles, and team', () => {
  it('uses stock descriptions for default and stock Cloudinary URLs in AR and EN', () => {
    expect(
      resolveSiteImageAlt({
        slug: 'legal-advisory-governance',
        locale: 'en',
      })
    ).toBe(SITE_IMAGES['legal-advisory-governance'].alt.en);

    expect(
      resolveSiteImageAlt({
        slug: 'legal-advisory-governance',
        locale: 'ar',
        overrides: {
          'legal-advisory-governance': DEFAULT_CLOUDINARY_URLS['legal-advisory-governance'],
        },
      })
    ).toBe(SITE_IMAGES['legal-advisory-governance'].alt.ar);
  });

  it('never reuses old stock AI descriptions or seeded heroImageAlt when an image override replaces the photo', () => {
    const slugs = [
      'home-hero',
      'about-library',
      'commercial-corporate',
      'legal-advisory-governance',
      'about-strip-coffee',
      'contact-building',
    ] as const;

    for (const slug of slugs) {
      for (const locale of ['ar', 'en'] as const) {
        const resolved = resolveSiteImageAlt({
          slug,
          locale,
          overrides: { [slug]: CUSTOM_URL_A },
          fallbackAlt:
            slug === 'home-hero' ? 'Contemporary Saudi architecture reflecting prestige' : undefined,
        });
        expect(resolved).toBe('');
        expect(resolved).not.toBe(SITE_IMAGES[slug].alt[locale]);
      }
    }
  });

  it('renders contextual AR/EN alt text for informative overrides and empty alt when marked decorative', () => {
    const overrides = { 'legal-advisory-governance': CUSTOM_URL_A, 'about-strip-coffee': CUSTOM_URL_B };
    const altOverrides = {
      'legal-advisory-governance': {
        ar: 'مكتب الاستشارات والحوكمة بمدينة جدة',
        en: 'Advisory and governance suite in Jeddah',
        decorative: false,
      },
      'about-strip-coffee': {
        ar: 'ضيافة القهوة العربية في صالة الاستقبال',
        en: 'Arabic coffee hospitality in the reception lounge',
        decorative: true,
      },
    };

    const arHtml = renderToStaticMarkup(
      <SiteImagesProvider overrides={overrides} altOverrides={altOverrides}>
        <ImageSlot slug="legal-advisory-governance" locale="ar" />
      </SiteImagesProvider>
    );
    const enHtml = renderToStaticMarkup(
      <SiteImagesProvider overrides={overrides} altOverrides={altOverrides}>
        <ImageSlot slug="legal-advisory-governance" locale="en" />
      </SiteImagesProvider>
    );
    expect(extractAlts(arHtml)).toEqual(['مكتب الاستشارات والحوكمة بمدينة جدة']);
    expect(extractAlts(enHtml)).toEqual(['Advisory and governance suite in Jeddah']);

    const decorativeOptionalHtml = renderToStaticMarkup(
      <SiteImagesProvider overrides={overrides} altOverrides={altOverrides}>
        <OptionalImageSlot slug="about-strip-coffee" locale="en" />
      </SiteImagesProvider>
    );
    expect(extractAlts(decorativeOptionalHtml)).toEqual(['']);
  });

  it('leaves service card thumbnails decorative on homepage and listing pages while headings convey service names', () => {
    const mockServices: PublicContentProjection[] = [
      {
        projectionId: 'service_legal-advisory-governance_en',
        entityType: 'service',
        entityId: 'legal-advisory-governance',
        locale: 'en',
        slug: 'legal-advisory-governance',
        title: 'Legal Advisory & Corporate Governance',
        summary: 'Preventive counsel for boards and executives.',
        blocks: [],
        metadata: { audiences: ['business'], iconName: 'Scale' },
        seo: {
          title: 'Legal Advisory',
          description: 'Desc',
          canonicalPath: '/en/services/legal-advisory-governance',
          alternatePaths: { ar: '/ar/services/legal-advisory-governance', en: '/en/services/legal-advisory-governance' },
        },
        publishedAt: '2026-12-01T00:00:00.000Z',
        version: 1,
      },
    ];

    const html = renderToStaticMarkup(
      <SiteImagesProvider>
        <ServicesPreview
          locale="en"
          initialServices={mockServices}
          messages={{
            eyebrow: 'Practice',
            heading: 'Practice Areas',
            description: 'Specialised expertise',
            filters: { all: 'All', individual: 'Individual', business: 'Business' },
            viewDetails: 'Details',
          }}
        />
      </SiteImagesProvider>
    );
    expect(html).toContain('Legal Advisory &amp; Corporate Governance');
    expect(extractAlts(html)).toEqual(['']);
  });

  it('handles decorative thumbnails, informative detail alt, URL-only legacy records, and decorative choices for ArticleCover and TeamPortrait', () => {
    // Card thumbnail: decorative
    expect(
      extractAlts(
        renderToStaticMarkup(
          <ArticleCover source={CUSTOM_URL_A} alt="Board governance briefing cover" thumbnail decorative />
        )
      )
    ).toEqual(['']);

    // Article detail: informative alt vs deliberate decorative vs URL-only legacy
    expect(
      extractAlts(
        renderToStaticMarkup(
          <ArticleCover source={CUSTOM_URL_A} alt="صورة قاعة التحكيم التجاري بالرياض" />
        )
      )
    ).toEqual(['صورة قاعة التحكيم التجاري بالرياض']);

    expect(
      extractAlts(
        renderToStaticMarkup(
          <ArticleCover source={CUSTOM_URL_A} alt="Should be hidden" decorative />
        )
      )
    ).toEqual(['']);

    expect(extractAlts(renderToStaticMarkup(<ArticleCover source={CUSTOM_URL_A} />))).toEqual(['']);

    // Team card: aria-hidden + empty alt
    const cardHtml = renderToStaticMarkup(
      <TeamPortrait source={CUSTOM_URL_A} name="Riyadh Alzahrani" alt="Managing partner portrait" decorative />
    );
    expect(cardHtml).toContain('aria-hidden="true"');
    expect(extractAlts(cardHtml)).toEqual(['']);

    // Team detail informative: exposed in accessibility tree (no aria-hidden on container) with alt
    const detailInformativeHtml = renderToStaticMarkup(
      <TeamPortrait source={CUSTOM_URL_A} name="Riyadh Alzahrani" alt="Lawyer Riyadh Alzahrani portrait" detail />
    );
    expect(detailInformativeHtml).not.toContain('aria-hidden="true"');
    expect(extractAlts(detailInformativeHtml)).toEqual(['Lawyer Riyadh Alzahrani portrait']);

    // Team detail deliberate decorative or URL-only legacy: aria-hidden + empty alt
    const detailDecorativeHtml = renderToStaticMarkup(
      <TeamPortrait source={CUSTOM_URL_A} name="Riyadh Alzahrani" alt="Ignored" decorative detail />
    );
    expect(detailDecorativeHtml).toContain('aria-hidden="true"');
    expect(extractAlts(detailDecorativeHtml)).toEqual(['']);

    const detailLegacyHtml = renderToStaticMarkup(
      <TeamPortrait source={CUSTOM_URL_A} name="Riyadh Alzahrani" detail />
    );
    expect(detailLegacyHtml).toContain('aria-hidden="true"');
    expect(extractAlts(detailLegacyHtml)).toEqual(['']);

    // Monogram fallback (invalid/non-Cloudinary source) stays aria-hidden with zero img
    const fallbackHtml = renderToStaticMarkup(
      <TeamPortrait source="" name="Riyadh Alzahrani" alt="Should not show img" detail />
    );
    expect(fallbackHtml).toContain('aria-hidden="true"');
    expect(fallbackHtml).not.toContain('<img');
  });

  it('suppresses contextual alt when slotAlt.src does not match active src URL', () => {
    expect(
      resolveSiteImageAlt({
        slug: 'real-estate-construction',
        locale: 'en',
        overrides: { 'real-estate-construction': CUSTOM_URL_B },
        altOverrides: {
          'real-estate-construction': {
            src: CUSTOM_URL_A,
            decorative: false,
            ar: 'نوافذ قديمة',
            en: 'Old windows',
          },
        },
      })
    ).toBe('');

    expect(
      resolveSiteImageAlt({
        slug: 'real-estate-construction',
        locale: 'en',
        overrides: { 'real-estate-construction': CUSTOM_URL_B },
        altOverrides: {
          'real-estate-construction': {
            src: CUSTOM_URL_B,
            decorative: false,
            ar: 'نوافذ حديثة',
            en: 'New windows',
          },
        },
      })
    ).toBe('New windows');
  });
});
