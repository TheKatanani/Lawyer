'use client';

import React, { useState } from 'react';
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
  const [failedSrc, setFailedSrc] = useState<string>();
  const resolvedSrc = resolveImageSrc(overrides, SITE_LOGO_KEY, DEFAULT_LOGO_SRC);
  const src = failedSrc === resolvedSrc ? DEFAULT_LOGO_SRC : resolvedSrc;

  return (
    <Image
      src={src}
      alt={alt}
      fill
      className={className}
      priority={priority}
      onError={() => {
        if (src !== DEFAULT_LOGO_SRC) setFailedSrc(resolvedSrc);
      }}
    />
  );
}
