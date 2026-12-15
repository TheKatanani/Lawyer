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

interface ImageSlotProps {
  slug: SiteImageSlug;
  locale: ImageLocale;
  priority?: boolean;
  /** Override default responsive sizes for narrow cards or full-bleed heroes */
  sizes?: string;
  /** Override aspect/height container sizing (defaults to 16:9 editorial frame) */
  aspectClassName?: string;
  className?: string;
  imgClassName?: string;
  decorative?: boolean;
  altOverride?: string;
  fallbackAlt?: string;
  children?: React.ReactNode;
}

const DEFAULT_SIZES = '(max-width: 768px) 100vw, (max-width: 1280px) 80vw, 1600px';

export function ImageSlot({
  slug,
  locale,
  priority = false,
  sizes = DEFAULT_SIZES,
  aspectClassName = 'aspect-video w-full',
  className = '',
  imgClassName = '',
  decorative = false,
  altOverride,
  fallbackAlt,
  children,
}: ImageSlotProps) {
  const image = SITE_IMAGES[slug];
  const overrides = useSiteImageOverrides();
  const altOverrides = useSiteImageAlts();
  const [failedSrc, setFailedSrc] = useState<string>();
  const src = resolveImageSrc(overrides, slug, image.src);
  const alt = resolveSiteImageAlt({
    slug,
    locale,
    overrides,
    altOverrides,
    decorative,
    altOverride,
    fallbackAlt,
  });

  if (failedSrc === src) {
    return (
      <div className={`relative overflow-hidden bg-signature ${aspectClassName} ${className}`}>
        {children}
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden bg-signature ${aspectClassName} ${className}`}>
      <Image
        src={src}
        alt={alt}
        fill
        priority={priority}
        sizes={sizes}
        onError={() => setFailedSrc(src)}
        className={`object-cover object-center ${imgClassName}`}
      />
      {children}
    </div>
  );
}
