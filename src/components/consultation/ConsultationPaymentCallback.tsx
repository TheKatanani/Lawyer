'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Copy,
  ShieldCheck,
  CreditCard,
  Clock,
  RefreshCw,
  MessageCircle,
} from 'lucide-react';
import {
  clearPendingConsultation,
  ConsultationReceiptData,
  loadPendingConsultation,
  verifyConsultationPaymentServer,
} from '@/lib/payment-confirmation';

interface Props {
  locale: string;
  paymentIdHint: string;
  consultationId: string;
  recoveryToken: string;
  paymentsEnabled?: boolean;
}

type CallbackPhase = 'checking' | 'paid' | 'pending' | 'failed' | 'unauthorized';

export function ConsultationPaymentCallback({
  locale,
  paymentIdHint,
  consultationId,
  recoveryToken: initialRecoveryToken,
  paymentsEnabled = false,
}: Props) {
  const isAr = locale === 'ar';
  const [phase, setPhase] = useState<CallbackPhase>('checking');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receiptData, setReceiptData] = useState<ConsultationReceiptData | null>(null);
  const [whatsappUrl, setWhatsappUrl] = useState<string | null>(null);
  const [activePaymentId, setActivePaymentId] = useState<string>(paymentIdHint);
  const [consultationRef, setConsultationRef] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const resolvedTokenRef = useRef<string>(initialRecoveryToken);

  const runServerVerification = useCallback(
    async (explicitToken?: string) => {
      const tokenToUse = explicitToken || resolvedTokenRef.current;
      if (!paymentsEnabled) {
        setPhase('failed');
        setError(isAr ? 'خدمة الدفع الإلكتروني غير مفعلة حالياً.' : 'Online payments are currently disabled.');
        return;
      }

      if (!consultationId || !tokenToUse) {
        setPhase('unauthorized');
        setError(
          isAr
            ? 'رمز التحقق من الجلسة مفقود أو غير صالح. يرجى فتح الرابط الأصلي للمعاملة.'
            : 'Payment recovery authorization is missing or expired.'
        );
        return;
      }

      setChecking(true);
      setError(null);

      const res = await verifyConsultationPaymentServer({
        consultationId,
        recoveryToken: tokenToUse,
        paymentId: activePaymentId || paymentIdHint || undefined,
      });

      setChecking(false);

      if (res.status?.reference) setConsultationRef(res.status.reference);
      if (res.status?.paymentId) setActivePaymentId(res.status.paymentId);

      if (res.outcome === 'paid' && res.status?.receipt) {
        setReceiptData(res.status.receipt);
        setWhatsappUrl(res.status.whatsappUrl || null);
        setPhase('paid');
        clearPendingConsultation();
        return;
      }

      if (res.outcome === 'pending') {
        setPhase('pending');
        return;
      }

      if (res.outcome === 'failed') {
        setPhase('failed');
        setError(
          isAr
            ? 'لم تكتمل عملية السداد. يمكنك المحاولة مرة أخرى عبر صفحة الاستشارة.'
            : 'Payment could not be completed. You may try again.'
        );
        return;
      }

      if (res.httpStatus === 401 || res.httpStatus === 403) {
        setPhase('unauthorized');
        setError(
          isAr
            ? 'تعذر التحقق من صلاحية الوصول لهذه المعاملة أو انتهت صلاحية رمز الاسترداد.'
            : 'Unable to authorize access to this payment status or recovery token expired.'
        );
        return;
      }

      setPhase('pending');
      setError(
        isAr
          ? 'تعذر تأكيد الحالة النهائية للسداد حالياً. يرجى الضغط على "التحقق من حالة الدفع".'
          : 'Could not confirm final payment status right now. Please check payment status.'
      );
    },
    [activePaymentId, consultationId, isAr, paymentIdHint, paymentsEnabled]
  );

  useEffect(() => {
    const stored = loadPendingConsultation(consultationId);
    const token = initialRecoveryToken || stored?.recoveryToken || '';
    resolvedTokenRef.current = token;
    void runServerVerification(token);
    // Run once on mount; manual re-checks go through the Check payment status button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copyReference = () => {
    if (receiptData?.reference) {
      navigator.clipboard.writeText(receiptData.reference);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  if (phase === 'checking') {
    return (
      <div className="max-w-md w-full mx-auto p-8 bg-surface border border-border rounded-sm text-center space-y-4 shadow-sm">
        <Loader2 className="w-10 h-10 text-gold-ink animate-spin mx-auto" />
        <h2 className="font-heading-ar font-bold text-base text-ink">
          {isAr ? 'جارٍ التحقق وتأكيد سداد الاستشارة...' : 'Verifying consultation payment...'}
        </h2>
        <p className="text-xs text-muted">
          {isAr
            ? 'لحظات ونؤكد حالة العملية عبر الخادم.'
            : 'Checking payment confirmation with our server.'}
        </p>
      </div>
    );
  }

  if (phase === 'pending') {
    return (
      <div className="max-w-lg w-full mx-auto p-8 bg-surface border border-amber-300 rounded-sm text-center space-y-5 shadow-sm">
        <div className="w-14 h-14 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center mx-auto border border-amber-200">
          <Clock className="w-8 h-8" />
        </div>
        <div className="space-y-2">
          <h2 className="font-heading-ar font-bold text-lg text-ink">
            {isAr ? 'عملية الدفع قيد التحقق' : 'Payment Confirmation Pending'}
          </h2>
          <p className="text-xs text-muted leading-relaxed">
            {isAr
              ? 'لم يرد تأكيد نهائي من مزود الدفع بعد. لا تقم بإجراء دفع جديد أو حجز آخر؛ اضغط على الزر أدناه للتحقق من حالة نفس العملية.'
              : 'Your payment has not reached a final confirmation state yet. Please do not submit a second payment; check the status of this payment below.'}
          </p>
          {error && <p className="text-xs text-amber-800 font-medium">{error}</p>}
          {(consultationRef || activePaymentId) && (
            <div className="mt-3 p-3 bg-canvas border border-border rounded text-[11px] font-mono text-muted space-y-1">
              {consultationRef && (
                <div>
                  {isAr ? 'مرجع الطلب:' : 'Reference:'} <span className="text-ink font-bold">{consultationRef}</span>
                </div>
              )}
              {activePaymentId && (
                <div dir="ltr">
                  Payment ID: <span className="text-ink">{activePaymentId}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            disabled={checking}
            onClick={() => void runServerVerification()}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-signature text-on-dark rounded text-xs font-semibold hover:bg-signature/90 transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>
              {checking
                ? isAr
                  ? 'جارٍ التحقق...'
                  : 'Checking...'
                : isAr
                ? 'التحقق من حالة الدفع'
                : 'Check payment status'}
            </span>
          </button>
          <Link
            href={`/${locale}/contact`}
            className="w-full sm:w-auto px-5 py-2.5 bg-canvas border border-border text-ink rounded text-xs font-semibold hover:bg-surface transition-colors"
          >
            {isAr ? 'التواصل مع المكتب' : 'Contact Support'}
          </Link>
        </div>
      </div>
    );
  }

  if (phase === 'unauthorized' || phase === 'failed' || !receiptData) {
    const retryHref =
      phase === 'failed' && consultationId
        ? `/${locale}/consultation?consultation=${encodeURIComponent(consultationId)}`
        : `/${locale}/consultation`;

    return (
      <div className="max-w-lg w-full mx-auto p-8 bg-surface border border-danger/30 rounded-sm text-center space-y-5 shadow-sm">
        <div className="w-14 h-14 rounded-full bg-danger/10 text-danger flex items-center justify-center mx-auto">
          <XCircle className="w-8 h-8" />
        </div>
        <div className="space-y-2">
          <h2 className="font-heading-ar font-bold text-lg text-ink">
            {phase === 'unauthorized'
              ? isAr
                ? 'تعذر استرداد حالة السداد'
                : 'Unable to Access Payment Status'
              : isAr
              ? 'تعذر استكمال السداد الإلكتروني'
              : 'Payment Could Not Be Completed'}
          </h2>
          <p className="text-xs text-muted leading-relaxed">
            {error || (isAr ? 'حدث خطأ أثناء معالجة العملية.' : 'An error occurred during payment verification.')}
          </p>
        </div>

        <div className="pt-4 border-t border-border flex items-center justify-center gap-3">
          {phase === 'failed' && (
            <Link
              href={retryHref}
              className="px-5 py-2.5 bg-gold-ink text-surface rounded text-xs font-semibold hover:bg-gold-ink/90 transition-colors"
            >
              {isAr ? 'إعادة محاولة الدفع' : 'Try Payment Again'}
            </Link>
          )}
          <Link
            href={`/${locale}/contact`}
            className="px-5 py-2.5 bg-canvas border border-border text-ink rounded text-xs font-semibold hover:bg-surface transition-colors"
          >
            {isAr ? 'التواصل المباشر' : 'Contact Support'}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-xl w-full mx-auto p-6 sm:p-10 bg-surface border border-border rounded-sm space-y-6 shadow-sm">
      <div className="text-center space-y-3">
        <div className="w-16 h-16 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-9 h-9" />
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100/60 text-emerald-900 border border-emerald-300 text-[11px] font-bold">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>{isAr ? 'تم سداد رسوم الاستشارة بنجاح' : 'Consultation Fee Paid Successfully'}</span>
        </span>
        <h1 className="font-heading-ar font-bold text-xl sm:text-2xl text-ink">
          {isAr ? 'تم تأكيد موعد وسداد الاستشارة القانونية' : 'Consultation Appointment & Payment Confirmed'}
        </h1>
        <p className="text-xs text-muted max-w-md mx-auto leading-relaxed">
          {isAr
            ? 'تم قيد عملية السداد بنجاح وربطها برقم طلب الاستشارة. سيتواصل معك المستشار القانوني لتأكيد تفاصيل الجلسة.'
            : 'Payment settled and linked to your consultation request. Our legal advisor will contact you shortly.'}
        </p>
      </div>

      {/* Official Electronic Receipt Card */}
      <div className="bg-canvas border border-border rounded p-5 space-y-3.5 text-xs font-sans">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <span className="text-muted">{isAr ? 'رقم مرجع الاستشارة' : 'Reference Number'}</span>
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold text-ink text-sm">{receiptData.reference}</span>
            <button
              onClick={copyReference}
              className="text-gold-ink hover:text-gold transition-colors p-1"
              title={isAr ? 'نسخ المرجع' : 'Copy'}
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            {copied && <span className="text-[10px] text-emerald-700">{isAr ? 'تم النسخ!' : 'Copied!'}</span>}
          </div>
        </div>

        <div className="flex items-center justify-between border-b border-border pb-3">
          <span className="text-muted">{isAr ? 'المبلغ المسدد' : 'Paid Amount'}</span>
          <span className="font-bold font-mono text-ink text-sm">
            {receiptData.amountSar} {receiptData.currency || 'SAR'}
          </span>
        </div>

        <div className="flex items-center justify-between border-b border-border pb-3">
          <span className="text-muted">{isAr ? 'وسيلة الدفع' : 'Payment Method'}</span>
          <span className="font-bold text-ink flex items-center gap-1.5 uppercase font-mono text-[11px]">
            <CreditCard className="w-3.5 h-3.5 text-gold-ink" />
            <span>{receiptData.method || 'Moyasar'}</span>
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-muted">{isAr ? 'رقم العملية في ميسّر' : 'Transaction ID'}</span>
          <span className="font-mono text-[11px] text-muted truncate max-w-[200px]" dir="ltr">
            {receiptData.paymentId}
          </span>
        </div>
      </div>

      {whatsappUrl && (
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 bg-[#25D366] hover:bg-[#20BA5A] text-white font-bold text-sm rounded-sm shadow-sm transition-all"
        >
          <MessageCircle className="w-4 h-4 fill-current" />
          <span>{isAr ? 'التواصل عبر واتساب' : 'Continue on WhatsApp'}</span>
        </a>
      )}

      <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3">
        <Link
          href={`/${locale}`}
          className="w-full sm:w-auto text-center px-6 py-2.5 bg-canvas border border-border text-ink rounded text-xs font-semibold hover:bg-surface transition-colors"
        >
          {isAr ? 'العودة للرئيسية' : 'Return to Home'}
        </Link>
        <Link
          href={`/${locale}/consultation`}
          className="w-full sm:w-auto text-center px-6 py-2.5 bg-gold-ink text-surface rounded text-xs font-semibold hover:bg-gold-ink/90 transition-colors shadow-xs"
        >
          {isAr ? 'طلب استشارة جديدة' : 'New Consultation'}
        </Link>
      </div>
    </div>
  );
}
