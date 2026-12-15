'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import {
  resolveImageSrc,
  resolveSiteImageAlt,
  SITE_IMAGES,
  type ImageLocale,
  type SiteImageSlug,
} from '@/lib/site-images';
import { useSiteImageAlts, useSiteImageOverrides } from './SiteImagesProvider';

interface OptionalImageSlotProps {
  slug: SiteImageSlug;
  locale: ImageLocale;
  sizes?: string;
  aspectClassName?: string;
  className?: string;
  imgClassName?: string;
  decorative?: boolean;
  altOverride?: string;
}

/**
 * Like ImageSlot, but for optional CMS-only slots that ship with no stock
 * image: renders nothing until a valid Cloudinary override is assigned in the
 * dashboard, so enabling the slot never requires a code change.
 */
export function OptionalImageSlot({
  slug,
  locale,
  sizes = '(max-width: 768px) 100vw, 50vw',
  aspectClassName = 'aspect-[4/5] w-full',
  className = '',
  imgClassName = '',
  decorative = false,
  altOverride,
}: OptionalImageSlotProps) {
  const image = SITE_IMAGES[slug];
  const overrides = useSiteImageOverrides();
  const altOverrides = useSiteImageAlts();
  const [failedSrc, setFailedSrc] = useState<string>();
  const src = resolveImageSrc(overrides, slug, image.src);

  if (!src || failedSrc === src) return null;

  const alt = resolveSiteImageAlt({
    slug,
    locale,
    overrides,
    altOverrides,
    decorative,
    altOverride,
  });

  return (
    <div className={`relative overflow-hidden bg-signature ${aspectClassName} ${className}`}>
      <Image
        src={src}
        alt={alt}
        fill
        sizes={sizes}
        onError={() => setFailedSrc(src)}
        className={`object-cover object-center ${imgClassName}`}
      />
    </div>
  );
}
