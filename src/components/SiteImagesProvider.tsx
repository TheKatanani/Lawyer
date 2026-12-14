'use client';

import React, { createContext, useContext } from 'react';
import type { ServiceImageAlts, SiteImageOverrides } from '@/lib/site-images';

const ServiceImageAltsContext = createContext<ServiceImageAlts>({});

const SiteImagesContext = createContext<SiteImageOverrides>({});

export function SiteImagesProvider({
  overrides,
  serviceAlts,
  children,
}: {
  overrides?: SiteImageOverrides;
  serviceAlts?: ServiceImageAlts;
  children: React.ReactNode;
}) {
  return (
    <SiteImagesContext.Provider value={overrides ?? {}}>
      <ServiceImageAltsContext.Provider value={serviceAlts ?? {}}>
        {children}
      </ServiceImageAltsContext.Provider>
    </SiteImagesContext.Provider>
  );
}

export function useSiteImageOverrides(): SiteImageOverrides {
  return useContext(SiteImagesContext);
}

export function useServiceImageAlts(): ServiceImageAlts {
  return useContext(ServiceImageAltsContext);
}
