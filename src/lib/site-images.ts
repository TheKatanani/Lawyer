export type ImageLocale = 'ar' | 'en';

export interface SiteImageMeta {
  src: string;
  width: number;
  height: number;
  alt: Record<ImageLocale, string>;
}

export const SITE_IMAGES = {
  'home-hero': {
    src: '/images/home-hero.webp',
    width: 1600,
    height: 1200,
    alt: {
      en: 'Executive Saudi law office table with stacked navy leather volumes and a brass scale of justice beside limestone pillars and a coastal skyline at dusk',
      ar: 'طاولة مكتب محاماة سعودي تنفيذي تضم مجلدات قانونية جلدية كحلية وميزان عدالة نحاسي بجانب أعمدة من الحجر الجيري وإطلالة على أفق ساحلي عند الغسق',
    },
  },
  'about-library': {
    src: '/images/about-library.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Prestigious Saudi law library with dark walnut bookshelves, leather-bound volumes, a limestone arch, and a brass scale of justice on a marble table',
      ar: 'مكتبة قانونية سعودية رصينة تضم أرفف خشب الجوز الداكن ومجلدات جلدية وقوساً حجرياً وميزان عدالة نحاسياً على طاولة رخامية',
    },
  },
  'criminal-litigation': {
    src: '/images/criminal-litigation.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Two open dark navy leather case folders, a sealed cream dossier, and a brass magnifying glass on a walnut desk with a brass scale of justice and city skyline',
      ar: 'ملفا قضية جلديان كحليان مفتوحان ومظروف كريمي مختوم وعدسة مكبرة نحاسية على مكتب من خشب الجوز مع ميزان عدالة نحاسي وأفق المدينة',
    },
  },
  'civil-litigation': {
    src: '/images/civil-litigation.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Three dark navy leather desk trays holding neatly tied stacks of ivory legal documents beside a brass scale of justice and mashrabiya window view',
      ar: 'ثلاث صوانٍ مكتبية من الجلد الكحلي تحتوي على رزم وثائق قانونية عاجية مربوطة بجانب ميزان عدالة نحاسي ونافذة مشربية',
    },
  },
  'family-law': {
    src: '/images/about-library.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Quiet private legal consultation library with a limestone arch, dark walnut bookshelves, a closed navy dossier, and a brass scale of justice',
      ar: 'مكتبة استشارات قانونية خاصة وهادئة تضم قوساً من الحجر الجيري وأرفف خشب الجوز وملفاً كحلياً مغلقاً وميزان عدالة نحاسياً',
    },
  },
  'estate-disputes': {
    src: '/images/estate-disputes.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Open dark navy estate ledger flanked by four ivory folders with brass corner clips, a brass divider compass, calibrated weights, and a gold fountain pen on a walnut desk',
      ar: 'سجل تركة جلدي كحلي مفتوح تحفّه أربعة ملفات عاجية بزوايا نحاسية وفرجار وأوزان معايرة وقلم حبر ذهبي على مكتب من خشب الجوز',
    },
  },
  'administrative-litigation': {
    src: '/images/administrative-litigation.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Closed dark navy leather clasp dossier on a travertine stone ledge in front of a grand limestone colonnade with golden mashrabiya arches and a brass scale of justice',
      ar: 'ملف جلدي كحلي مغلق بمشبك نحاسي على حافة من الحجر الجيري أمام رواق أعمدة وأقواس مشربية ذهبية وميزان عدالة نحاسي',
    },
  },
  'commercial-corporate': {
    src: '/images/commercial-corporate.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Three stacked dark navy corporate minute books beside a heavy brass embossing seal press and ivory sheet on a walnut boardroom table',
      ar: 'ثلاثة دفاتر محاضر شركات جلدية كحلية مرصوصة بجانب مكبس ختم نحاسي ثقيل وورقة عاجية على طاولة اجتماعات خشبية',
    },
  },
  'banking-finance': {
    src: '/images/banking-finance.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Heavy brass vault key resting beside a dark navy leather portfolio inside an open steel safe with bound ledgers and brass scales in the background',
      ar: 'مفتاح خزنة نحاسي ثقيل بجانب ملف جلدي كحلي داخل خزنة مفتوحة تضم سجلات مجلدة مع ميزان عدالة نحاسي في الخلفية',
    },
  },
  'enforcement-debt-recovery': {
    src: '/images/enforcement-debt-recovery.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Polished brass official seal stamp beside a cord-bound ivory enforcement dossier and brass paperweight on a dark marble desk',
      ar: 'ختم رسمي نحاسي مصقول بجانب ملف تنفيذ عاجي مربوط بحبل ومثقل ورق نحاسي على مكتب من الرخام الداكن',
    },
  },
  'real-estate-construction': {
    src: '/images/administrative-litigation.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Closed dark navy leather portfolio resting on a travertine stone ledge overlooking a limestone architectural colonnade with golden arches and brass scales',
      ar: 'ملف جلدي كحلي مغلق على حافة من حجر الترافرتين يطل على رواق أعمدة وأقواس معمارية ذهبية وميزان عدالة نحاسي',
    },
  },
  'labour-employment': {
    src: '/images/labour-employment.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Two symmetrical closed dark navy leather contract folios with ivory pages beside a gold fountain pen and brushed brass desk timepiece on a dark walnut table',
      ar: 'ملفا عقود جلديان كحليان متناظران بأوراق عاجية بجانب قلم حبر ذهبي وساعة مكتبية نحاسية على طاولة من خشب الجوز الداكن',
    },
  },
  'arbitration-mediation': {
    src: '/images/arbitration-mediation.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Symmetrical arbitration boardroom table with two facing dark navy leather chairs and a walnut and brass gavel resting on a dark veined marble block between two navy dossiers',
      ar: 'طاولة تحكيم متناظرة يتقابل حولها كرسيان جلديان كحليان وتتوسطها مطرقة خشبية ونحاسية فوق قاعدة رخامية داكنة بين ملفين كحليين',
    },
  },
  'bankruptcy-restructuring': {
    src: '/images/enforcement-debt-recovery.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Bound ivory financial restructuring ledger secured with cord beside a brushed brass official seal and geometric counterweight on a dark marble desk',
      ar: 'سجل مالي عاجي لإعادة التنظيم المالي مربوط بحبل بجانب ختم رسمي نحاسي ومثقل ورق هندسي على مكتب من الرخام الداكن',
    },
  },
  'waqf-family-wealth': {
    src: '/images/waqf-family-wealth.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Gold Islamic geometric eight-pointed star lattice casting crisp shadows across an open dark navy leather folio with ivory deed pages on a walnut desk',
      ar: 'مجسم هندسي إسلامي ذهبي بنجمة ثمانية يُلقي ظلاله على ملف جلدي كحلي مفتوح يضم وثيقة وقف عاجية على مكتب من الجوز',
    },
  },
  'ip-franchising': {
    src: '/images/ip-franchising.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Warm ivory presentation certificate embossed with a raised gold eight-pointed star seal sliding from a dark navy leather portfolio beside a brass stylus',
      ar: 'شهادة عاجية ممهورة بختم هندسي ذهبي بارز تخرج من حافظة جلدية كحلية بجانب أداة نقش نحاسية',
    },
  },
  'foreign-investment': {
    src: '/images/foreign-investment.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Brushed brass globe centered on Saudi Arabia beside a closed navy leather dossier and model container vessel overlooking port cranes at dusk',
      ar: 'كرة أرضية نحاسية تُبرز المملكة العربية السعودية بجانب ملف جلدي كحلي ومجسم سفينة شحن مع إطلالة على رافعات ميناء عند الغسق',
    },
  },
  'legal-advisory-governance': {
    src: '/images/legal-advisory-governance.webp',
    width: 1600,
    height: 900,
    alt: {
      en: 'Open dark navy leather governance binder with tabbed ivory index dividers, gold fountain pen, and brushed brass paperweight on a walnut boardroom table',
      ar: 'ملف حوكمة جلدي كحلي مفتوح بفواصل عاجية وقلم حبر ذهبي ومثقل ورق نحاسي على طاولة اجتماعات من خشب الجوز',
    },
  },
  'about-strip-coffee': {
    src: '',
    width: 1200,
    height: 1500,
    alt: {
      en: 'Traditional Arabic coffee dallah pots in the law office majlis with a warm sunset view over the sea',
      ar: 'دلال قهوة عربية في مجلس المكتب مع إطلالة دافئة على البحر وقت الغروب',
    },
  },
  'about-strip-seating': {
    src: '',
    width: 1200,
    height: 1500,
    alt: {
      en: 'Black leather seating in the law office reception beside a panoramic seafront window',
      ar: 'كنب جلدي أسود في استقبال المكتب بجانب نافذة بانورامية تطل على البحر',
    },
  },
  'about-strip-corniche': {
    src: '',
    width: 1200,
    height: 1500,
    alt: { en: 'Coastal view framed by green leaves from the office window', ar: 'إطلالة ساحلية من نافذة المكتب بين أوراق خضراء' },
  },
  'contact-building': {
    src: '',
    width: 1200,
    height: 1500,
    alt: {
      en: 'Exterior of the law firm office building illuminated at dusk',
      ar: 'الواجهة الخارجية لمبنى مكتب المحاماة مضاءة وقت الغسق',
    },
  },
} as const satisfies Record<string, SiteImageMeta>;

export type SiteImageSlug = keyof typeof SITE_IMAGES;
export const SITE_LOGO_KEY = 'site-logo' as const;
export const DEFAULT_LOGO_SRC = '/logo-gold-emblem.png';
export type SiteImageKey = SiteImageSlug | typeof SITE_LOGO_KEY;
export const SITE_IMAGE_KEYS: readonly SiteImageKey[] = [
  ...(Object.keys(SITE_IMAGES) as SiteImageSlug[]),
  SITE_LOGO_KEY,
];
export type SiteImageOverrides = Record<string, string>;

export interface SiteImageAltEntry {
  src?: string;
  decorative?: boolean;
  ar?: string;
  en?: string;
}

export type SiteImageAltOverrides = Record<string, SiteImageAltEntry>;

const CLOUDINARY_HTTPS_PREFIX = 'https://res.cloudinary.com/';
const MAX_OVERRIDE_URL_LENGTH = 500;

export const DEFAULT_CLOUDINARY_URLS: Record<SiteImageKey, string> = {
  'home-hero':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962806/rma-site/defaults/home-hero.webp',
  'about-library':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962797/rma-site/defaults/about-library.webp',
  'criminal-litigation':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962803/rma-site/defaults/criminal-litigation.webp',
  'civil-litigation':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962801/rma-site/defaults/civil-litigation.webp',
  'family-law':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962797/rma-site/defaults/about-library.webp',
  'estate-disputes':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962805/rma-site/defaults/estate-disputes.webp',
  'administrative-litigation':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962798/rma-site/defaults/administrative-litigation.webp',
  'commercial-corporate':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962802/rma-site/defaults/commercial-corporate.webp',
  'banking-finance':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962800/rma-site/defaults/banking-finance.webp',
  'enforcement-debt-recovery':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962804/rma-site/defaults/enforcement-debt-recovery.webp',
  'real-estate-construction':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962798/rma-site/defaults/administrative-litigation.webp',
  'labour-employment':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962808/rma-site/defaults/labour-employment.webp',
  'arbitration-mediation':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962799/rma-site/defaults/arbitration-mediation.webp',
  'bankruptcy-restructuring':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962804/rma-site/defaults/enforcement-debt-recovery.webp',
  'waqf-family-wealth':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962810/rma-site/defaults/waqf-family-wealth.webp',
  'ip-franchising':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962807/rma-site/defaults/ip-franchising.webp',
  'foreign-investment':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962806/rma-site/defaults/foreign-investment.webp',
  'legal-advisory-governance':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962809/rma-site/defaults/legal-advisory-governance.webp',
  'site-logo':
    'https://res.cloudinary.com/dhgk61npp/image/upload/v1795962811/rma-site/defaults/logo-gold-emblem.png',
  // Optional slots: no stock default. They stay hidden until an approved
  // Cloudinary image is assigned from the dashboard.
  'about-strip-coffee': '',
  'about-strip-seating': '',
  'about-strip-corniche': '',
  'contact-building': '',
};

export function isAllowedImageOverrideUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > MAX_OVERRIDE_URL_LENGTH) return false;
  if (!value.startsWith(CLOUDINARY_HTTPS_PREFIX)) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

export function resolveImageSrc(
  overrides: SiteImageOverrides | undefined | null,
  key: string,
  fallback: string
): string {
  const raw = overrides?.[key];
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return isAllowedImageOverrideUrl(trimmed) ? trimmed : fallback;
}

export function isSiteImageSlug(slug: string): slug is SiteImageSlug {
  return Object.prototype.hasOwnProperty.call(SITE_IMAGES, slug);
}

export function getSiteImage(slug: string): SiteImageMeta | undefined {
  return isSiteImageSlug(slug) ? SITE_IMAGES[slug] : undefined;
}

/**
 * Resolves accessible alt text for a configured site image slot.
 * Never reuses the old stock AI description when a photo has been replaced,
 * and honors explicit decorative markings and localized override descriptions.
 */
export function resolveSiteImageAlt({
  slug,
  locale,
  overrides,
  altOverrides,
  decorative = false,
  altOverride,
  fallbackAlt,
}: {
  slug: SiteImageSlug;
  locale: ImageLocale;
  overrides?: SiteImageOverrides | null;
  altOverrides?: SiteImageAltOverrides | null;
  decorative?: boolean;
  altOverride?: string;
  fallbackAlt?: string;
}): string {
  if (decorative) return '';
  if (altOverride !== undefined) return altOverride;

  const image = SITE_IMAGES[slug];
  const src = resolveImageSrc(overrides, slug, image.src);
  const stockCloudinary = DEFAULT_CLOUDINARY_URLS[slug];
  const isStockImage =
    Boolean(src) &&
    (src === image.src || (Boolean(stockCloudinary) && src === stockCloudinary));

  const rawSlotAlt = altOverrides?.[slug];
  const slotAlt =
    rawSlotAlt && (!rawSlotAlt.src || rawSlotAlt.src.trim() === src)
      ? rawSlotAlt
      : undefined;

  if (slotAlt?.decorative) return '';

  const contextualAlt = (locale === 'ar' ? slotAlt?.ar : slotAlt?.en)?.trim() || '';
  if (contextualAlt) return contextualAlt;

  if (isStockImage) {
    return fallbackAlt?.trim() || image.alt[locale];
  }

  // Replaced / custom override without saved contextual alt for this locale:
  // return empty string rather than stale stock AI description.
  return '';
}
