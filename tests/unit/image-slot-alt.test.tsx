import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImageSlot } from '@/components/ImageSlot';
import { SiteImagesProvider } from '@/components/SiteImagesProvider';
import { SITE_IMAGES } from '@/lib/site-images';

const OVERRIDE_URL =
  'https://res.cloudinary.com/dhgk61npp/image/upload/v1797024459/rma-legal/sdhbtyilfqsqdxbrlhxf.webp';

function renderAdvisoryAlt(overrides?: Record<string, string>, altOverride?: string) {
  const html = renderToStaticMarkup(
    <SiteImagesProvider overrides={overrides}>
      <ImageSlot slug="legal-advisory-governance" locale="en" altOverride={altOverride} />
    </SiteImagesProvider>
  );
  return html.match(/alt="([^"]*)"/)?.[1];
}

describe('ImageSlot legal-advisory-governance alt text', () => {
  it('keeps the stock alt text when no dashboard override is set', () => {
    expect(renderAdvisoryAlt()).toBe(SITE_IMAGES['legal-advisory-governance'].alt.en);
  });

  it('uses an empty decorative alt when a dashboard image override is set', () => {
    expect(
      renderAdvisoryAlt({ 'legal-advisory-governance': OVERRIDE_URL })
    ).toBe('');
  });

  it('preserves an explicit alt override', () => {
    expect(
      renderAdvisoryAlt(
        { 'legal-advisory-governance': OVERRIDE_URL },
        'Consultation at the law office'
      )
    ).toBe('Consultation at the law office');
  });
});
