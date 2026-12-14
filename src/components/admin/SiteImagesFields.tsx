'use client';

import React, { useRef, useState } from 'react';
import Image from 'next/image';
import {
  AlertCircle,
  Image as LucideImage,
  Loader2,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { SiteSettings } from '@/server/types';
import {
  DEFAULT_CLOUDINARY_URLS,
  DEFAULT_LOGO_SRC,
  isAllowedImageOverrideUrl,
  isServiceImageSlot,
  type ServiceImageAlt,
  resolveImageSrc,
  SITE_IMAGE_KEYS,
  SITE_IMAGES,
  SITE_LOGO_KEY,
  type SiteImageKey,
} from '@/lib/site-images';

interface SiteImageSlotConfig {
  key: SiteImageKey;
  labelAr: string;
  defaultSrc: string;
  isLogo?: boolean;
}

const SLOT_LABELS_AR: Record<SiteImageKey, string> = {
  'site-logo': 'شعار الشركة (الترويسة والتذييل)',
  'home-hero': 'صورة الواجهة الرئيسية (Hero)',
  'about-library': 'صورة صفحة عن الشركة',
  'criminal-litigation': 'القضايا الجنائية والدفاع الجزائي',
  'civil-litigation': 'القضايا المدنية والتعويضات',
  'family-law': 'الأحوال الشخصية وقضايا الأسرة',
  'estate-disputes': 'المواريث والتركات',
  'administrative-litigation': 'القضايا الإدارية',
  'commercial-corporate': 'القضايا التجارية والشركات',
  'banking-finance': 'المنازعات المصرفية والتمويلية',
  'enforcement-debt-recovery': 'التنفيذ وتحصيل الحقوق',
  'real-estate-construction': 'العقارات والمقاولات',
  'labour-employment': 'القضايا العمالية',
  'arbitration-mediation': 'التحكيم والوساطة',
  'bankruptcy-restructuring': 'الإفلاس وإعادة التنظيم المالي',
  'waqf-family-wealth': 'الأوقاف والثروات العائلية',
  'ip-franchising': 'الملكية الفكرية والامتياز التجاري',
  'foreign-investment': 'الاستثمار الأجنبي والمعاملات الدولية',
  'legal-advisory-governance': 'الاستشارات القانونية والحوكمة',
  'about-strip-coffee': 'شريط عن الشركة: صورة القهوة والغروب (اختيارية)',
  'about-strip-seating': 'شريط عن الشركة: صورة الكنب أمام البحر (اختيارية)',
  'about-strip-corniche': 'شريط عن الشركة: إطلالة المكتب (اختيارية)',
  'contact-building': 'صورة مبنى المكتب بصفحة التواصل (اختيارية)',
};

const ORDERED_SLOT_KEYS: SiteImageKey[] = [
  SITE_LOGO_KEY,
  ...SITE_IMAGE_KEYS.filter((k) => k !== SITE_LOGO_KEY),
];

const SITE_IMAGE_SLOTS: SiteImageSlotConfig[] = ORDERED_SLOT_KEYS.map((key) => ({
  key,
  labelAr: SLOT_LABELS_AR[key],
  defaultSrc: key === SITE_LOGO_KEY ? DEFAULT_LOGO_SRC : SITE_IMAGES[key].src,
  isLogo: key === SITE_LOGO_KEY,
}));

interface SiteImagesFieldsProps {
  settings: SiteSettings;
  setSettings: React.Dispatch<React.SetStateAction<SiteSettings | null>>;
  uploadImageFile: (file: File, altLabel: string | { ar: string; en: string }) => Promise<string>;
}

export function SiteImagesFields({
  settings,
  setSettings,
  uploadImageFile,
}: SiteImagesFieldsProps) {
  const [uploadingKey, setUploadingKey] = useState<SiteImageKey | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputsRef = useRef<Partial<Record<SiteImageKey, HTMLInputElement | null>>>({});

  const siteImages = settings.siteImages ?? {};

  const setSlotValue = (key: SiteImageKey, value: string) => {
    setSettings((prev) => {
      if (!prev) return prev;
      const nextMap = { ...(prev.siteImages ?? {}) };
      if (value === '') {
        delete nextMap[key];
      } else {
        nextMap[key] = value;
      }
      if (!isServiceImageSlot(key)) return { ...prev, siteImages: nextMap };
      const nextAlts = { ...(prev.serviceImageAlts ?? {}) };
      const src = value.trim();
      if (nextAlts[key]?.src !== src) delete nextAlts[key];
      return { ...prev, siteImages: nextMap, serviceImageAlts: nextAlts };
    });
  };

  const setSlotAlt = (key: SiteImageKey, entry: ServiceImageAlt | undefined) => {
    if (!isServiceImageSlot(key)) return;
    setSettings((prev) => {
      if (!prev || (entry && prev.siteImages?.[key]?.trim() !== entry.src)) return prev;
      const nextAlts = { ...(prev.serviceImageAlts ?? {}) };
      if (entry) nextAlts[key] = entry;
      else delete nextAlts[key];
      return { ...prev, serviceImageAlts: nextAlts };
    });
  };

  const handleFillEmptyDefaults = () => {
    setUploadError(null);
    setSettings((prev) => {
      if (!prev) return prev;
      const nextMap = { ...(prev.siteImages ?? {}) };
      for (const key of SITE_IMAGE_KEYS) {
        const defaultUrl = DEFAULT_CLOUDINARY_URLS[key];
        if (!defaultUrl) continue; // optional slots stay hidden until assigned explicitly
        if (!nextMap[key] || nextMap[key].trim() === '') {
          nextMap[key] = defaultUrl;
        }
      }
      return { ...prev, siteImages: nextMap };
    });
  };

  const handleSlotFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    slot: SiteImageSlotConfig
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingKey(slot.key);
    setUploadError(null);
    try {
      const secureUrl = await uploadImageFile(file, slot.labelAr);
      setSlotValue(slot.key, secureUrl);
    } catch (err: any) {
      setUploadError(err?.message || 'حدث خطأ أثناء رفع الصورة إلى Cloudinary');
    } finally {
      setUploadingKey(null);
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-border pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-heading-ar font-bold text-lg text-ink flex items-center gap-2">
            <LucideImage className="w-5 h-5 text-gold-ink" />
            <span>صور الموقع والشعار (Cloudinary Overrides)</span>
          </h2>
          <p className="text-muted text-[11px] mt-1">
            يمكنك استبدال شعار الشركة أو الصور الثابتة في الموقع بروابط Cloudinary، أو ترك الحقل فارغاً لاستخدام الصورة الأصلية.
          </p>
        </div>

        <button
          type="button"
          onClick={handleFillEmptyDefaults}
          className="inline-flex items-center gap-2 px-3.5 py-2 bg-canvas border border-gold/50 text-ink rounded text-xs font-semibold hover:bg-gold/10 transition-colors cursor-pointer self-start sm:self-auto"
        >
          <Sparkles className="w-3.5 h-3.5 text-gold-ink" />
          <span>تعبئة الحقول الفارغة بنسخ الصور الحالية على Cloudinary</span>
        </button>
      </div>

      {uploadError && (
        <div className="p-3 rounded bg-red-500/10 border border-red-500/30 text-red-700 flex items-center gap-2 text-xs">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{uploadError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4">
        {SITE_IMAGE_SLOTS.map((slot) => {
          const rawValue = siteImages[slot.key] ?? '';
          const trimmedValue = rawValue.trim();
          const hasValue = rawValue.length > 0;
          const isInvalid = trimmedValue.length > 0 && !isAllowedImageOverrideUrl(trimmedValue);
          const previewSrc = resolveImageSrc(siteImages, slot.key, slot.defaultSrc);
          const isUploading = uploadingKey === slot.key;
          const savedAlt = isServiceImageSlot(slot.key) ? settings.serviceImageAlts?.[slot.key] : undefined;
          const alt = savedAlt?.src === trimmedValue ? savedAlt : undefined;
          const showAlt = isServiceImageSlot(slot.key) && isAllowedImageOverrideUrl(trimmedValue)
            && trimmedValue !== DEFAULT_CLOUDINARY_URLS[slot.key];

          return (
            <div
              key={slot.key}
              className="p-4 bg-canvas rounded border border-border flex flex-col sm:flex-row sm:items-center gap-4"
            >
              <div
                className={`relative w-24 h-16 rounded border border-border overflow-hidden flex-shrink-0 ${
                  slot.isLogo ? 'bg-signature p-1.5' : 'bg-surface'
                }`}
              >
                {previewSrc ? (
                  <Image
                    src={previewSrc}
                    alt={slot.labelAr}
                    fill
                    unoptimized
                    className={slot.isLogo ? 'object-contain' : 'object-cover'}
                  />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center text-muted">
                    <LucideImage className="w-5 h-5" />
                  </span>
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor={`site-image-${slot.key}`}
                    className="font-bold text-ink text-xs"
                  >
                    {slot.labelAr}
                  </label>
                  <span className="text-[10px] font-mono text-muted">{slot.key}</span>
                </div>

                <input
                  id={`site-image-${slot.key}`}
                  type="text"
                  inputMode="url"
                  dir="ltr"
                  value={rawValue}
                  onChange={(e) => setSlotValue(slot.key, e.target.value)}
                  placeholder="https://res.cloudinary.com/... (فارغ = الصورة الأصلية)"
                  className={`w-full px-3 py-1.5 bg-surface border rounded text-xs text-ink focus:outline-none font-mono ${
                    isInvalid
                      ? 'border-red-500 focus:border-red-500'
                      : 'border-border focus:border-gold'
                  }`}
                />

                {isInvalid && (
                  <p className="text-[11px] text-red-600 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                    <span>يجب أن يبدأ الرابط بـ https://res.cloudinary.com/ وأن لا يتجاوز 500 حرف.</span>
                  </p>
                )}

                {showAlt && (
                  <fieldset className="space-y-2 rounded border border-border p-2 text-xs">
                    <legend className="font-semibold">النص البديل لقارئ الشاشة</legend>
                    <label className="block">
                      <span>نوع الصورة البديلة</span>
                      <select
                        className="ms-2 max-w-full rounded border border-border bg-surface p-1"
                        value={alt ? (alt.decorative ? 'decorative' : 'described') : ''}
                        onChange={(e) => setSlotAlt(slot.key,
                          e.target.value === 'decorative' ? { src: trimmedValue, decorative: true }
                            : { src: trimmedValue, decorative: false, ar: '', en: '' })}
                      >
                        <option value="" disabled>اختر نوع الصورة</option>
                        <option value="described">صورة تحتاج إلى وصف</option>
                        <option value="decorative">صورة زخرفية (بدون وصف)</option>
                      </select>
                    </label>
                    {!alt && <p>لن يستخدم قارئ الشاشة وصف الصورة الأصلية مع هذا الرابط. اختر نوع الصورة لإضافة وصف أو اعتمادها كزخرفية.</p>}
                    {alt && !alt.decorative && (
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label>الوصف بالعربية
                          <input className="block w-full rounded border border-border bg-surface p-1" dir="rtl"
                            maxLength={300} required value={alt.ar}
                            onChange={(e) => setSlotAlt(slot.key, { ...alt, ar: e.target.value })} />
                        </label>
                        <label lang="en">English alt text
                          <input className="block w-full rounded border border-border bg-surface p-1" dir="ltr"
                            maxLength={300} required value={alt.en}
                            onChange={(e) => setSlotAlt(slot.key, { ...alt, en: e.target.value })} />
                        </label>
                      </div>
                    )}
                  </fieldset>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    ref={(el) => {
                      fileInputsRef.current[slot.key] = el;
                    }}
                    onChange={(e) => handleSlotFileChange(e, slot)}
                  />

                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => fileInputsRef.current[slot.key]?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gold-ink text-surface rounded text-xs font-semibold hover:bg-gold-ink/90 transition-colors shadow-xs cursor-pointer disabled:opacity-60"
                  >
                    {isUploading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>جارٍ الرفع...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5" />
                        <span>رفع صورة جديدة</span>
                      </>
                    )}
                  </button>

                  {hasValue && (
                    <button
                      type="button"
                      onClick={() => setSlotValue(slot.key, '')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-border text-ink rounded text-xs font-medium hover:bg-border/30 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-muted" />
                      <span>استرجاع الأصلية</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
