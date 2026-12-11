'use client';

import { useState } from 'react';
import Image from 'next/image';
import { isAllowedImageOverrideUrl } from '@/lib/site-images';

export function ArticleCover({ source, thumbnail = false }: { source: unknown; thumbnail?: boolean }) {
  const url = typeof source === 'string' ? source.trim() : '';
  const [failed, setFailed] = useState<string>();
  if (!isAllowedImageOverrideUrl(url) || failed === url) return null;
  return (
    <div className={`relative w-full overflow-hidden rounded-sm border border-border ${thumbnail ? 'mb-4 aspect-[16/9]' : 'aspect-[16/10] sm:aspect-[2/1]'}`}>
      <Image src={url} alt="" fill
        sizes={thumbnail ? '(max-width: 767px) 90vw, (max-width: 1023px) 42vw, 360px' : '(max-width: 920px) 95vw, 864px'}
        className="object-cover" onError={() => setFailed(url)} />
    </div>
  );
}
