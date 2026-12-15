'use client';

import React, { useEffect, useId, useRef } from 'react';
import { AlertCircle, AlertTriangle, Loader2 } from 'lucide-react';

interface ConfirmDeleteDialogProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  error?: string | null;
  deleting?: boolean;
  cancelLabel?: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Maps HTTP/network deletion failures to clear Arabic user-facing messages.
 */
export function formatAdminDeleteErrorAr(entityLabelAr: string, status?: number): string {
  if (status === 401 || status === 403) {
    return `تعذّر حذف ${entityLabelAr}: لا تملك الصلاحية اللازمة لإتمام هذا الإجراء.`;
  }
  if (status === 404) {
    return `تعذّر العثور على ${entityLabelAr} المطلوب حذفه.`;
  }
  if (typeof status === 'number') {
    return `فشل حذف ${entityLabelAr} من الخادم. يرجى المحاولة مرة أخرى.`;
  }
  return `تعذّر الاتصال بالخادم أثناء حذف ${entityLabelAr}. يرجى المحاولة مرة أخرى.`;
}

/**
 * Accessible confirmation alertdialog matching Articles/Team permanent-delete UX,
 * with Cancel focused as the safe default and double-submit protection while deleting.
 */
export function ConfirmDeleteDialog({
  open,
  title,
  description,
  error,
  deleting = false,
  cancelLabel = 'إلغاء',
  confirmLabel = 'تأكيد الحذف النهائي',
  onCancel,
  onConfirm,
}: ConfirmDeleteDialogProps) {
  const titleId = useId();
  const descId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    cancelBtnRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, deleting, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!deleting) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => e.stopPropagation()}
        className="bg-surface border border-border rounded-sm max-w-md w-full p-6 space-y-4 shadow-xl"
      >
        <div className="flex items-center gap-3 text-danger">
          <AlertTriangle className="w-6 h-6 flex-shrink-0" />
          <h3 id={titleId} className="font-heading-ar font-bold text-lg text-ink">
            {title}
          </h3>
        </div>

        <div id={descId} className="text-xs text-muted leading-relaxed space-y-2">
          {description}
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 bg-danger/10 border border-danger/30 rounded-sm flex items-center gap-2 text-xs text-danger"
          >
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="pt-3 border-t border-border flex items-center justify-end gap-3 text-xs">
          <button
            ref={cancelBtnRef}
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="px-4 py-2 bg-canvas border border-border text-ink rounded hover:bg-canvas/80 font-semibold disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className="px-4 py-2 bg-danger text-white rounded hover:bg-danger/90 font-semibold disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{deleting ? 'جارٍ الحذف...' : confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
