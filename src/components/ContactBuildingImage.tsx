'use client';

import React from 'react';
import { resolveImageSrc, SITE_IMAGES, type ImageLocale } from '@/lib/site-images';
import { OptionalImageSlot } from './OptionalImageSlot';
import { useSiteImageOverrides } from './SiteImagesProvider';

/**
 * Optional office-building photo shown beside the Contact page address card.
 * Hidden until the dashboard slot has an approved Cloudinary image; never
 * displaces the address, directions or contact buttons.
 */
export function ContactBuildingImage({ locale }: { locale: ImageLocale }) {
  const overrides = useSiteImageOverrides();
  const src = resolveImageSrc(overrides, 'contact-building', SITE_IMAGES['contact-building'].src);

  if (!src) return null;

  return (
    <OptionalImageSlot
      slug="contact-building"
      locale={locale}
      sizes="(max-width: 1024px) 100vw, 40vw"
      aspectClassName="aspect-[3/4] w-full"
      className="rounded-sm border border-border shadow-sm"
    />
  );
}
