import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CLOUDINARY_URLS,
  DEFAULT_LOGO_SRC,
  isAllowedImageOverrideUrl,
  resolveImageSrc,
  SITE_IMAGE_KEYS,
  SITE_IMAGES,
  SITE_LOGO_KEY,
} from '@/lib/site-images';

describe('site-images overrides and validation', () => {
  it('falls back to the default path when overrides are missing, undefined, or empty', () => {
    expect(resolveImageSrc(undefined, 'home-hero', SITE_IMAGES['home-hero'].src)).toBe(
      '/images/home-hero.webp'
    );
    expect(resolveImageSrc(null, SITE_LOGO_KEY, DEFAULT_LOGO_SRC)).toBe(
      '/logo-gold-emblem.png'
    );
    expect(resolveImageSrc({}, 'about-library', SITE_IMAGES['about-library'].src)).toBe(
      '/images/about-library.webp'
    );
    expect(
      resolveImageSrc({ 'home-hero': '' }, 'home-hero', SITE_IMAGES['home-hero'].src)
    ).toBe('/images/home-hero.webp');
    expect(
      resolveImageSrc({ 'home-hero': '   ' }, 'home-hero', SITE_IMAGES['home-hero'].src)
    ).toBe('/images/home-hero.webp');
  });

  it('uses valid Cloudinary override URLs and trims surrounding whitespace', () => {
    const validUrl =
      'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962806/rma-site/defaults/home-hero.webp';
    expect(isAllowedImageOverrideUrl(validUrl)).toBe(true);
    expect(
      resolveImageSrc({ 'home-hero': validUrl }, 'home-hero', SITE_IMAGES['home-hero'].src)
    ).toBe(validUrl);
    expect(
      resolveImageSrc(
        { 'home-hero': `  ${validUrl}  ` },
        'home-hero',
        SITE_IMAGES['home-hero'].src
      )
    ).toBe(validUrl);
  });

  it('rejects non-Cloudinary, javascript:, malformed, relative, and oversized URLs and falls back safely', () => {
    const badUrls = [
      '',
      'not-a-valid-url',
      'https://[::1',
      'https://evil.example/x.png',
      'http://res.cloudinary.com/dhgk61npp/image/upload/x.png',
      'https://res.cloudinary.com.evil.example/x.png',
      'javascript:alert(1)',
      'data:image/png;base64,iVBORw0KGgo=',
      '/images/home-hero.webp',
      'https://res.cloudinary.com/' + 'a'.repeat(474), // 27 + 474 = 501 chars (> 500)
    ];

    for (const url of badUrls) {
      expect(isAllowedImageOverrideUrl(url)).toBe(false);
      expect(
        resolveImageSrc({ 'home-hero': url }, 'home-hero', SITE_IMAGES['home-hero'].src)
      ).toBe('/images/home-hero.webp');
    }

    const exactly500 = 'https://res.cloudinary.com/' + 'a'.repeat(473);
    expect(exactly500.length).toBe(500);
    expect(isAllowedImageOverrideUrl(exactly500)).toBe(true);
  });

  it('covers all 19 keys in SITE_IMAGE_KEYS with valid DEFAULT_CLOUDINARY_URLS entries', () => {
    expect(SITE_IMAGE_KEYS).toHaveLength(19);
    expect(new Set(SITE_IMAGE_KEYS).size).toBe(19);
    expect(SITE_IMAGE_KEYS).toContain(SITE_LOGO_KEY);

    for (const key of SITE_IMAGE_KEYS) {
      const defaultUrl = DEFAULT_CLOUDINARY_URLS[key];
      expect(defaultUrl).toBeTruthy();
      expect(isAllowedImageOverrideUrl(defaultUrl)).toBe(true);
    }

    expect(DEFAULT_CLOUDINARY_URLS['family-law']).toBe(
      DEFAULT_CLOUDINARY_URLS['about-library']
    );
    expect(DEFAULT_CLOUDINARY_URLS['real-estate-construction']).toBe(
      DEFAULT_CLOUDINARY_URLS['administrative-litigation']
    );
    expect(DEFAULT_CLOUDINARY_URLS['bankruptcy-restructuring']).toBe(
      DEFAULT_CLOUDINARY_URLS['enforcement-debt-recovery']
    );
  });
});
