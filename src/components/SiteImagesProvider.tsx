'use client';

import React, { createContext, useContext } from 'react';
import type { SiteImageOverrides } from '@/lib/site-images';

const SiteImagesContext = createContext<SiteImageOverrides>({});

export function SiteImagesProvider({
  overrides,
  children,
}: {
  overrides?: SiteImageOverrides;
  children: React.ReactNode;
}) {
  return (
    <SiteImagesContext.Provider value={overrides ?? {}}>
      {children}
    </SiteImagesContext.Provider>
  );
}

export function useSiteImageOverrides(): SiteImageOverrides {
  return useContext(SiteImagesContext);
}
