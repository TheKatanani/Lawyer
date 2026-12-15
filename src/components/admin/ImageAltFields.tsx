'use client';

import React from 'react';

interface ImageAltFieldsProps {
  idPrefix: string;
  decorative: boolean;
  altAr: string;
  altEn: string;
  onDecorativeChange: (decorative: boolean) => void;
  onAltArChange: (value: string) => void;
  onAltEnChange: (value: string) => void;
  hasCustomImage?: boolean;
}

/**
 * Reusable bilingual (Arabic / English) alt text and deliberate decorative
 * toggle fields for dashboard image overrides.
 */
export function ImageAltFields({
  idPrefix,
  decorative,
  altAr,
  altEn,
  onDecorativeChange,
  onAltArChange,
  onAltEnChange,
  hasCustomImage = false,
}: ImageAltFieldsProps) {
  return (
    <div className="space-y-2.5 pt-2 border-t border-border/60">
      <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
        <input
          id={`${idPrefix}-decorative`}
          type="checkbox"
          checked={decorative}
          onChange={(e) => onDecorativeChange(e.target.checked)}
          className="w-3.5 h-3.5 accent-gold"
        />
        <span className="font-semibold">
          صورة زخرفية (Decorative — بدون نص بديل لقارئات الشاشة)
        </span>
      </label>

      {!decorative && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label htmlFor={`${idPrefix}-alt-ar`} className="block text-[11px] font-semibold text-ink">
                النص البديل (بالعربية)
              </label>
              <input
                id={`${idPrefix}-alt-ar`}
                type="text"
                maxLength={300}
                value={altAr}
                onChange={(e) => onAltArChange(e.target.value)}
                placeholder="وصف موجز لمحتوى الصورة بالعربية..."
                className="w-full px-2.5 py-1.5 bg-surface border border-border rounded text-xs text-ink focus:outline-none focus:border-gold"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor={`${idPrefix}-alt-en`} className="block text-[11px] font-semibold text-ink">
                Alt Text (English)
              </label>
              <input
                id={`${idPrefix}-alt-en`}
                type="text"
                dir="ltr"
                maxLength={300}
                value={altEn}
                onChange={(e) => onAltEnChange(e.target.value)}
                placeholder="Concise English description of the image..."
                className="w-full px-2.5 py-1.5 bg-surface border border-border rounded text-xs text-ink focus:outline-none focus:border-gold"
              />
            </div>
          </div>

          {hasCustomImage && !altAr.trim() && !altEn.trim() && (
            <p className="text-[11px] text-muted">
              تُعرض الصورة المستبدلة كزخرفية (<span dir="ltr" className="font-mono">alt=&quot;&quot;</span>) ما لم يُضف وصف عربي وإنجليزي لها.
            </p>
          )}
        </>
      )}
    </div>
  );
}
