'use client';

import React from 'react';
import { resolveImageSrc, SITE_IMAGES, type ImageLocale } from '@/lib/site-images';
import { OptionalImageSlot } from './OptionalImageSlot';
import { useSiteImageOverrides } from './SiteImagesProvider';

const STRIP_KEYS = ['about-strip-coffee', 'about-strip-seating', 'about-strip-corniche'] as const;

/**
 * Optional office photo strip for the About page. Hidden until at least
 * one of its dashboard image slots has an approved Cloudinary image.
 */
export function AboutOfficeStrip({ locale }: { locale: ImageLocale }) {
  const overrides = useSiteImageOverrides();
  const activeKeys = STRIP_KEYS.filter(
    (key) => resolveImageSrc(overrides, key, SITE_IMAGES[key].src) !== ''
  );

  if (activeKeys.length === 0) return null;

  return (
    <div
      className={`grid grid-cols-1 gap-6 ${
        activeKeys.length === 3 ? 'sm:grid-cols-3' : activeKeys.length === 2 ? 'sm:grid-cols-2' : 'sm:max-w-xl sm:mx-auto'
      }`}
    >
      {activeKeys.map((key) => (
        <OptionalImageSlot
          key={key}
          slug={key}
          locale={locale}
          sizes={activeKeys.length === 3 ? '(max-width: 640px) 100vw, 31vw' : '(max-width: 640px) 100vw, 45vw'}
          aspectClassName="aspect-[4/5] w-full"
          className="rounded-sm border border-border shadow-sm"
        />
      ))}
    </div>
  );
}
