'use client';

import React, { createContext, useContext } from 'react';
import type { SiteImageAltOverrides, SiteImageOverrides } from '@/lib/site-images';

const SiteImagesContext = createContext<SiteImageOverrides>({});
const SiteImageAltsContext = createContext<SiteImageAltOverrides>({});

export function SiteImagesProvider({
  overrides,
  altOverrides,
  children,
}: {
  overrides?: SiteImageOverrides;
  altOverrides?: SiteImageAltOverrides;
  children: React.ReactNode;
}) {
  return (
    <SiteImagesContext.Provider value={overrides ?? {}}>
      <SiteImageAltsContext.Provider value={altOverrides ?? {}}>
        {children}
      </SiteImageAltsContext.Provider>
    </SiteImagesContext.Provider>
  );
}

export function useSiteImageOverrides(): SiteImageOverrides {
  return useContext(SiteImagesContext);
}

export function useSiteImageAlts(): SiteImageAltOverrides {
  return useContext(SiteImageAltsContext);
}
