'use client';

import React from 'react';
import Image from 'next/image';
import { DEFAULT_LOGO_SRC, resolveImageSrc, SITE_LOGO_KEY } from '@/lib/site-images';
import { useSiteImageOverrides } from './SiteImagesProvider';

interface SiteLogoProps {
  alt: string;
  className?: string;
  priority?: boolean;
}

export function SiteLogo({
  alt,
  className = 'object-contain',
  priority = false,
}: SiteLogoProps) {
  const overrides = useSiteImageOverrides();
  const src = resolveImageSrc(overrides, SITE_LOGO_KEY, DEFAULT_LOGO_SRC);

  return <Image src={src} alt={alt} fill className={className} priority={priority} />;
}
