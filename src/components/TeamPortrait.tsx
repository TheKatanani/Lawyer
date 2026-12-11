'use client';

import { useState } from 'react';
import Image from 'next/image';
import { isAllowedImageOverrideUrl } from '@/lib/site-images';

export function TeamPortrait({ source, name, detail = false }: {
  source: unknown;
  name: string;
  detail?: boolean;
}) {
  const url = typeof source === 'string' ? source.trim() : '';
  const [failedSource, setFailedSource] = useState<string>();
  const showImage = isAllowedImageOverrideUrl(url) && failedSource !== url;
  return (
    <div aria-hidden="true" className={`relative flex items-center justify-center overflow-hidden rounded-full border-gold/40 bg-signature font-heading-ar font-bold text-on-dark ${detail ? 'h-24 w-24 border-2 text-4xl' : 'h-16 w-16 border text-2xl transition-transform duration-300 group-hover:scale-105'}`}>
      {showImage ? <Image src={url} alt="" fill sizes={detail ? '96px' : '64px'} className="object-cover object-[center_35%]" onError={() => setFailedSource(url)} /> : (name.charAt(0) || 'م')}
    </div>
  );
}
