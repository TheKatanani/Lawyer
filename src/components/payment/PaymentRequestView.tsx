'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import { applePayOptions, MoyasarForm } from '@/components/payment/MoyasarForm';
import { verifyInvoicePaymentServer } from '@/lib/payment-confirmation';
import {
  CheckCircle2,
  Printer,
  Download,
  MessageSquare,
  ShieldCheck,
  AlertCircle,
  Building2,
  Calendar,
  CreditCard,
  Lock,
  Clock,
  FileText,
  RefreshCw,
} from 'lucide-react';

interface PaymentRequestReceiptData {
  reference: string;
  moyasarPaymentId: string;
  amountSar: number;
  amountMinor: number;
  currency: string;
  paidAt: string;
  payerName: string;
  paymentMethod?: string | null;
  maskedCard?: string;
}

interface PaymentRequestData {
  id: string;
  token: string;
  clientName: string;
  payerName?: string | null;
  serviceCategory: string;
  amountSar: number;
  amountMinor: number;
  currency?: string;
  description: string;
  status: 'unpaid' | 'paid' | 'cancelled';
  paymentState?: 'unpaid' | 'pending' | 'failed' | 'paid';
  pendingPaymentId?: string | null;
  paymentMethod?: string | null;
  paidAt?: string | null;
  createdAt: string;
  expiresAt?: string | null;
  isExpired?: boolean;
  moyasarPaymentId?: string | null;
  maskedCard?: string;
  receipt?: PaymentRequestReceiptData | null;
}

interface PaymentRequestViewProps {
  initialData: PaymentRequestData;
  locale: string;
  publishableKey: string;
  applePayEnabled: boolean;
  paymentsEnabled?: boolean;
  officialPhone: string;
  officialWhatsApp: string;
}

export function PaymentRequestView({
  initialData,
  locale,
  publishableKey,
  applePayEnabled,
  paymentsEnabled = false,
  officialPhone,
  officialWhatsApp,
}: PaymentRequestViewProps) {
  const isAr = locale === 'ar';
  const hasPublishableKey =
    typeof publishableKey === 'string' && publishableKey.trim().length > 0;
  const [data, setData] = useState<PaymentRequestData>(initialData);
  const [verifying, setVerifying] = useState(false);
  const [paymentConfirmationPending, setPaymentConfirmationPending] = useState(
    initialData.status !== 'paid' && initialData.paymentState === 'pending'
  );
  const [pendingPaymentId, setPendingPaymentId] = useState<string | null>(
    initialData.pendingPaymentId || null
  );
  const [formAttemptKey, setFormAttemptKey] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(
    initialData.status !== 'paid' && initialData.paymentState === 'failed'
      ? isAr
        ? 'لم تكتمل محاولة السداد السابقة. يمكنك المحاولة مرة أخرى.'
        : 'The previous payment attempt failed. You may try again.'
      : null
  );

  const verifyAndSettlePayment = useCallback(
    async (paymentId?: string) => {
      setVerifying(true);
      setErrorMsg(null);
      const res = await verifyInvoicePaymentServer({
        token: data.token,
        paymentId: paymentId || undefined,
      });

      if (res.data) {
        setData((prev) => ({
          ...prev,
          ...res.data,
        }));
      }

      if (res.outcome === 'paid') {
        setPaymentConfirmationPending(false);
        setPendingPaymentId(null);
        setVerifying(false);
        if (typeof window !== 'undefined') {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
        return;
      }

      if (res.outcome === 'pending') {
        setPaymentConfirmationPending(true);
        if (paymentId) setPendingPaymentId(paymentId);
        else if (res.data?.pendingPaymentId) setPendingPaymentId(res.data.pendingPaymentId);
        setVerifying(false);
        return;
      }

      if (res.outcome === 'failed') {
        setPaymentConfirmationPending(false);
        setPendingPaymentId(null);
        setFormAttemptKey((k) => k + 1);
        setErrorMsg(
          isAr
            ? 'تعذر إتمام السداد. يمكنك مراجعة بيانات البطاقة والمحاولة مرة أخرى.'
            : 'Payment could not be completed. Please review your details and try again.'
        );
        setVerifying(false);
        if (typeof window !== 'undefined') {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
        return;
      }

      setVerifying(false);
      if (res.data?.paymentState === 'pending') {
        setPaymentConfirmationPending(true);
      } else {
        setPaymentConfirmationPending(false);
        setErrorMsg(
          isAr ? 'تعذر التحقق من حالة السداد. يرجى المحاولة مجدداً.' : 'Unable to verify payment status.'
        );
      }
    },
    [data.token, isAr]
  );

  // Recover status on provider redirect return (?id=...) or persisted pending state (never trust ?status=failed as proof)
  useEffect(() => {
    if (typeof window === 'undefined' || data.status === 'paid' || !paymentsEnabled) return;
    const url = new URL(window.location.href);
    const paymentIdHint = url.searchParams.get('id')?.trim();

    if (paymentIdHint) {
      setPaymentConfirmationPending(true);
      setPendingPaymentId(paymentIdHint);
      void verifyAndSettlePayment(paymentIdHint);
      return;
    }

    if (data.paymentState === 'pending') {
      void verifyAndSettlePayment(data.pendingPaymentId || undefined);
    }
    // Run once on mount for redirect/refresh recovery.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getPaymentOptions = () => ({
    amount: data.amountMinor,
    currency: data.currency || 'SAR',
    description: `RMA Legal - ${data.id} - ${data.clientName}`,
    language: locale,
    fixed_width: false,
    publishable_api_key: publishableKey,
    callback_url: `${window.location.origin}/${locale}/pay/${data.token}`,
    methods: applePayEnabled ? ['creditcard', 'applepay'] : ['creditcard'],
    ...(applePayEnabled && { apple_pay: applePayOptions }),
    use_payment_intent: true,
    metadata: {
      requestId: data.id,
      token: data.token,
    },
    on_initiating: async function () {
      try {
        setErrorMsg(null);
        const checkoutRes = await fetch(`/api/invoices/${encodeURIComponent(data.token)}/checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ locale }),
        });
        const checkoutJson = await checkoutRes.json();

        if (checkoutRes.status === 409 && checkoutJson.alreadyPaid && checkoutJson.data) {
          setData((prev) => ({
            ...prev,
            ...checkoutJson.data,
            status: 'paid',
          }));
          setPaymentConfirmationPending(false);
          setErrorMsg(null);
          return false;
        }

        if (checkoutRes.status === 409 && checkoutJson.paymentPending) {
          setPaymentConfirmationPending(true);
          setPendingPaymentId(checkoutJson.paymentId || checkoutJson.data?.pendingPaymentId || null);
          if (checkoutJson.data) {
            setData((prev) => ({ ...prev, ...checkoutJson.data }));
          }
          return false;
        }

        if (!checkoutRes.ok || !checkoutJson.paymentIntent?.client_secret) {
          setErrorMsg(
            checkoutJson.error ||
              (isAr ? 'تعذر بدء عملية الدفع. يرجى المحاولة لاحقاً.' : 'Unable to initiate payment.')
          );
          return false;
        }

        return {
          payment_intent: {
            id: checkoutJson.paymentIntent.id,
            client_secret: checkoutJson.paymentIntent.client_secret,
          },
        };
      } catch {
        setErrorMsg(isAr ? 'تعذر التحقق من حالة الطلب قبل الدفع.' : 'Pre-payment check failed.');
        return false;
      }
    },
    on_completed: async function (payment: any) {
      if (payment?.id) {
        setPaymentConfirmationPending(true);
        setPendingPaymentId(payment.id);
        void verifyAndSettlePayment(payment.id);
      }
    },
    on_failed: function () {
      setPaymentConfirmationPending(true);
      void verifyAndSettlePayment(pendingPaymentId || undefined);
    },
  });

  const handlePrint = () => {
    window.print();
  };

  const receiptRef = data.receipt?.reference || data.id;
  const receiptPayerName = data.receipt?.payerName || data.payerName || data.clientName;
  const receiptCurrency = data.receipt?.currency || data.currency || 'SAR';
  const receiptAmountSar = data.receipt?.amountSar ?? data.amountSar;
  const receiptPaymentId = data.receipt?.moyasarPaymentId || data.moyasarPaymentId || '-';
  const receiptPaidAt = data.receipt?.paidAt || data.paidAt;
  const receiptMethod = data.receipt?.paymentMethod || data.paymentMethod;
  const receiptMaskedCard = data.receipt?.maskedCard || data.maskedCard;

  const handleDownloadReceipt = () => {
    const formattedDate = receiptPaidAt
      ? new Date(receiptPaidAt).toLocaleString(isAr ? 'ar-SA' : 'en-US')
      : '-';
    const escapeHtml = (v: string) =>
      String(v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));
    const html = `<!doctype html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(isAr ? `إيصال سداد - ${receiptRef}` : `Payment Receipt - ${receiptRef}`)}</title>
<style>
  body { font-family: Tahoma, Arial, sans-serif; background: #f6f2ea; color: #202522; padding: 32px; }
  .card { max-width: 680px; margin: 0 auto; background: #fff; border: 1px solid #d9d1c2; border-radius: 12px; padding: 28px; }
  .title { font-size: 20px; font-weight: bold; margin: 0 0 8px; }
  .row { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #eee; font-size: 14px; }
  .amt { background: #202522; color: #fff; padding: 16px; border-radius: 8px; display: flex; justify-content: space-between; margin-top: 16px; font-weight: bold; font-size: 18px; }
</style>
</head>
<body>
  <div class="card">
    <h1 class="title">${escapeHtml(isAr ? 'إيصال سداد إلكتروني' : 'Electronic Payment Receipt')}</h1>
    <p style="color:#666;font-size:12px;">${escapeHtml(isAr ? 'شركة رياض محمد الزهراني للمحاماة والاستشارات القانونية' : 'Riyadh Mohammed Alzahrani Law Firm & Legal Consultations')}</p>
    <div class="row"><span>${isAr ? 'رقم طلب السداد' : 'Payment Request Ref'}</span><strong>${escapeHtml(receiptRef)}</strong></div>
    <div class="row"><span>${isAr ? 'معرّف الدفع (Moyasar)' : 'Moyasar Payment ID'}</span><strong>${escapeHtml(receiptPaymentId)}</strong></div>
    <div class="row"><span>${isAr ? 'اسم الدافع / العميل' : 'Payer / Client Name'}</span><strong>${escapeHtml(receiptPayerName)}</strong></div>
    <div class="row"><span>${isAr ? 'بيان الخدمة' : 'Legal Service'}</span><strong>${escapeHtml(data.serviceCategory)}</strong></div>
    <div class="row"><span>${isAr ? 'تاريخ السداد' : 'Payment Date'}</span><strong>${escapeHtml(formattedDate)}</strong></div>
    <div class="row"><span>${isAr ? 'وسيلة الدفع' : 'Payment Method'}</span><strong>${escapeHtml(String(receiptMethod || 'Card'))} ${receiptMaskedCard ? escapeHtml(receiptMaskedCard) : ''}</strong></div>
    <div class="amt"><span>${isAr ? 'المبلغ المسدد' : 'Total Paid'}</span><span>${receiptAmountSar.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${escapeHtml(receiptCurrency)}</span></div>
  </div>
</body>
</html>`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `receipt-${receiptRef}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const getWhatsAppLink = () => {
    const rawPhone = officialWhatsApp.replace(/[^0-9]/g, '');
    const msg = isAr
      ? `السلام عليكم ورحمة الله،\nأفيدكم بأنه تم سداد طلب السداد رقم (${receiptRef}) بمبلغ ${receiptAmountSar} ${receiptCurrency} لصالح شركة رياض محمد الزهراني للمحاماة.\nاسم الدافع: ${receiptPayerName}\nتاريخ السداد: ${receiptPaidAt ? new Date(receiptPaidAt).toLocaleDateString('ar-SA') : ''}`
      : `Dear RMA Legal Team,\nPayment of ${receiptAmountSar} ${receiptCurrency} for Request Ref (${receiptRef}) has been completed successfully.\nPayer: ${receiptPayerName}`;
    return `https://wa.me/${rawPhone}?text=${encodeURIComponent(msg)}`;
  };

  return (
    <div className="min-h-screen bg-canvas py-10 sm:py-16 px-4 sm:px-6 lg:px-8 font-body-ar">
      <div className="max-w-2xl mx-auto space-y-8">
        {/* Top Branding Header */}
        <div className="text-center space-y-3">
          <div className="flex justify-center">
            <div className="relative w-44 h-14 sm:w-56 sm:h-[4.5rem]">
              <Image
                src="/logo-gold-full.png"
                alt="شركة رياض محمد الزهراني للمحاماة والاستشارات القانونية"
                fill
                priority
                className="object-contain"
              />
            </div>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gold/10 text-gold-ink text-xs font-medium">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>
              {isAr
                ? 'بوابة السداد الإلكتروني المعتمدة | شركة مرخصة بالمملكة'
                : 'Official Certified Payment Gateway | Licensed Saudi Firm'}
            </span>
          </div>
        </div>

        {/* Verifying Loader State */}
        {verifying && (
          <div className="bg-surface rounded-2xl p-8 border border-border shadow-sm text-center space-y-4">
            <div className="w-12 h-12 border-3 border-gold border-t-transparent rounded-full animate-spin mx-auto" />
            <h3 className="font-heading-ar font-bold text-ink text-lg">
              {isAr ? 'جاري التحقق من عملية السداد...' : 'Verifying your payment...'}
            </h3>
            <p className="text-sm text-muted">
              {isAr
                ? 'يرجى الانتظار ثوانٍ معدودة لتأكيد المعاملة وإصدار الإيصال'
                : 'Please wait a moment while we confirm the transaction with the bank'}
            </p>
          </div>
        )}

        {/* ERROR NOTICE */}
        {errorMsg && !verifying && !paymentConfirmationPending && (
          <div className="bg-danger/10 border border-danger/20 rounded-xl p-4 flex items-start gap-3 text-danger text-sm">
            <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">{isAr ? 'تعذر إتمام الدفع' : 'Payment Error'}</p>
              <p>{errorMsg}</p>
            </div>
          </div>
        )}

        {/* PENDING UNRESOLVED CONFIRMATION PANEL */}
        {data.status === 'unpaid' && !verifying && paymentConfirmationPending && !data.isExpired && (
          <div className="bg-surface rounded-2xl border border-amber-300 shadow-sm p-6 sm:p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center mx-auto border border-amber-200">
              <Clock className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h3 className="font-heading-ar font-bold text-base text-ink">
                {isAr ? 'عملية الدفع قيد التحقق' : 'Payment Confirmation Pending'}
              </h3>
              <p className="text-xs text-muted leading-relaxed max-w-md mx-auto">
                {isAr
                  ? 'لم يرد تأكيد نهائي من مزود الدفع بعد. لا تقم بإجراء دفع جديد؛ يمكنك التحقق من حالة نفس العملية عبر الزر أدناه.'
                  : 'We have not received final confirmation from the payment provider yet. Please do not initiate a second payment; check the status of this payment below.'}
              </p>
              {pendingPaymentId && (
                <p className="text-[11px] font-mono text-muted" dir="ltr">
                  Payment ID: {pendingPaymentId}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void verifyAndSettlePayment(pendingPaymentId || undefined)}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-sm bg-signature text-on-dark text-xs font-semibold hover:bg-signature/90 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isAr ? 'التحقق من حالة الدفع' : 'Check payment status'}</span>
            </button>
          </div>
        )}

        {/* STATE A: PAID -> ELECTRONIC RECEIPT */}
        {data.status === 'paid' && !verifying && (
          <div
            id="printable-receipt"
            className="bg-surface rounded-2xl border border-border/80 shadow-md p-6 sm:p-10 space-y-8 relative overflow-hidden"
          >
            {/* Top receipt accent strip */}
            <div className="absolute top-0 left-0 right-0 h-2 bg-gradient-to-r from-gold to-gold-ink" />

            {/* Receipt Header */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-border/60 pb-6">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-success/10 text-success flex items-center justify-center">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <div>
                  <span className="text-xs font-semibold text-success uppercase tracking-wider">
                    {isAr ? 'عملية سداد معتمدة' : 'Confirmed Payment'}
                  </span>
                  <h1 className="font-heading-ar font-bold text-2xl text-ink">
                    {isAr ? 'إيصال سداد إلكتروني' : 'Electronic Payment Receipt'}
                  </h1>
                </div>
              </div>

              <div className="text-right sm:text-left rtl:sm:text-left ltr:sm:text-right">
                <span className="text-xs text-muted block">{isAr ? 'رقم الإيصال المرجعي' : 'Receipt Ref'}</span>
                <span className="font-mono font-bold text-ink text-base">{receiptRef}</span>
              </div>
            </div>

            {/* Receipt Details Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm">
              <div className="p-3.5 rounded-xl bg-canvas/60 border border-border/40 space-y-1">
                <span className="text-xs text-muted block">{isAr ? 'اسم الدافع / العميل' : 'Payer / Client Name'}</span>
                <span className="font-semibold text-ink text-base block">{receiptPayerName}</span>
              </div>

              <div className="p-3.5 rounded-xl bg-canvas/60 border border-border/40 space-y-1">
                <span className="text-xs text-muted block">{isAr ? 'بيان الخدمة القانونية' : 'Legal Service'}</span>
                <span className="font-semibold text-ink text-base block">{data.serviceCategory}</span>
              </div>

              <div className="p-3.5 rounded-xl bg-canvas/60 border border-border/40 space-y-1">
                <span className="text-xs text-muted block">{isAr ? 'تاريخ وتوقيت السداد' : 'Payment Timestamp'}</span>
                <span className="font-medium text-ink block">
                  {receiptPaidAt ? new Date(receiptPaidAt).toLocaleString(isAr ? 'ar-SA' : 'en-US') : '-'}
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-canvas/60 border border-border/40 space-y-1">
                <span className="text-xs text-muted block">{isAr ? 'وسيلة الدفع والمعرّف' : 'Method & Transaction ID'}</span>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-ink uppercase">
                    {receiptMethod === 'applepay'
                      ? 'Apple Pay'
                      : receiptMethod === 'mada'
                      ? 'Mada (مدى)'
                      : receiptMethod === 'office'
                      ? (isAr ? 'سداد مكتبي' : 'Office Cash')
                      : 'Card'}
                  </span>
                  {receiptMaskedCard && (
                    <span className="text-xs text-muted font-mono">{receiptMaskedCard}</span>
                  )}
                </div>
                {receiptPaymentId && receiptPaymentId !== '-' && (
                  <span className="text-[11px] text-muted font-mono block truncate" dir="ltr">
                    Moyasar ID: {receiptPaymentId}
                  </span>
                )}
              </div>
            </div>

            {/* Amount Banner */}
            <div className="rounded-xl bg-signature text-on-dark p-5 flex items-center justify-between">
              <div>
                <span className="text-xs text-on-dark/70 block">
                  {isAr ? 'المبلغ الإجمالي المسدد' : 'Total Amount Paid'}
                </span>
                <span className="text-xs text-gold">
                  {isAr ? 'سداد نظامي معتمد' : 'Authorized Transaction'}
                </span>
              </div>
              <div className="text-right rtl:text-right ltr:text-left">
                <span className="text-3xl font-body-ar font-bold text-white tabular-nums">
                  {receiptAmountSar.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
                <span className="text-sm font-semibold text-gold mr-1.5 ml-1.5">
                  {isAr && receiptCurrency === 'SAR' ? 'ر.س' : receiptCurrency}
                </span>
              </div>
            </div>

            {/* Legal / Regulatory Notice */}
            <div className="border-t border-border/60 pt-4 text-xs text-muted space-y-1 leading-relaxed">
              <p>
                {isAr
                  ? 'هذا المستند يمثل إيصال سداد إلكتروني معتمد صادر عن شركة رياض محمد الزهراني للمحاماة والاستشارات القانونية.'
                  : 'This document constitutes an official Electronic Payment Receipt issued by Riyadh Mohammed Alzahrani Law Firm & Legal Consultations.'}
              </p>
              <p className="text-[11px] text-muted/80">
                {isAr
                  ? 'يُحفظ هذا الإيصال لأغراض التوثيق الإجرائي والمالي لملف القضية أو الاستشارة.'
                  : 'Retain this electronic receipt for procedural and administrative engagement records.'}
              </p>
            </div>

            {/* Action Buttons (Hidden when printing) */}
            <div className="flex flex-col sm:flex-row items-center gap-3 pt-2 print:hidden">
              <button
                type="button"
                onClick={handlePrint}
                className="w-full sm:w-1/3 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-ink/20 text-ink font-semibold text-sm hover:bg-canvas transition shadow-sm"
              >
                <Printer className="w-4 h-4 text-gold-ink" />
                <span>{isAr ? 'طباعة الإيصال' : 'Print Receipt'}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadReceipt}
                className="w-full sm:w-1/3 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-gold/50 bg-gold/10 text-ink font-semibold text-sm hover:bg-gold/20 transition shadow-sm"
              >
                <Download className="w-4 h-4 text-gold-ink" />
                <span>{isAr ? 'تنزيل الإيصال' : 'Download Receipt'}</span>
              </button>

              <a
                href={getWhatsAppLink()}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-1/3 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-success text-white font-semibold text-sm hover:bg-success/90 transition shadow-sm"
              >
                <MessageSquare className="w-4 h-4" />
                <span>{isAr ? 'تأكيد عبر واتساب' : 'WhatsApp'}</span>
              </a>
            </div>
          </div>
        )}

        {/* STATE B: UNPAID -> MOYASAR CHECKOUT */}
        {data.status === 'unpaid' && !verifying && !data.isExpired && (
          <div className="space-y-6">
            {/* Request Summary Card */}
            <div className="bg-surface rounded-2xl border border-border shadow-sm p-6 sm:p-8 space-y-6">
              <div className="flex items-center justify-between border-b border-border/60 pb-4">
                <div>
                  <span className="text-xs font-semibold text-gold-ink uppercase tracking-wider block">
                    {isAr ? 'طلب سداد إلكتروني' : 'Payment Request'}
                  </span>
                  <h1 className="font-heading-ar font-bold text-2xl text-ink">
                    {data.serviceCategory}
                  </h1>
                </div>
                <div className="text-right rtl:text-right ltr:text-left">
                  <span className="text-xs text-muted block">{isAr ? 'المرجع' : 'Reference'}</span>
                  <span className="font-mono font-semibold text-ink text-sm">{data.id}</span>
                </div>
              </div>

              {/* Client & Description Info */}
              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between py-2 border-b border-border/30">
                  <span className="text-muted">{isAr ? 'اسم العميل / الطرف' : 'Client Name'}</span>
                  <span className="font-semibold text-ink">{data.clientName}</span>
                </div>

                {data.description && (
                  <div className="py-2 border-b border-border/30">
                    <span className="text-muted block text-xs mb-1">
                      {isAr ? 'تفاصيل السداد والملاحظات' : 'Payment Description'}
                    </span>
                    <p className="text-ink text-sm leading-relaxed">{data.description}</p>
                  </div>
                )}

                {data.expiresAt && (
                  <div className="flex items-center justify-between py-2 text-xs text-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-gold-ink" />
                      <span>{isAr ? 'تاريخ انتهاء صلاحية الرابط' : 'Link Valid Until'}</span>
                    </span>
                    <span>{new Date(data.expiresAt).toLocaleDateString(isAr ? 'ar-SA' : 'en-US')}</span>
                  </div>
                )}
              </div>

              {/* Amount Display */}
              <div className="rounded-xl bg-canvas p-4 sm:p-5 flex items-center justify-between border border-border/80">
                <div>
                  <span className="text-xs text-muted block">{isAr ? 'المبلغ المستحق' : 'Amount Due'}</span>
                  <span className="text-xs font-medium text-gold-ink">
                    {isAr ? 'شامل الرسوم البنكية' : 'Bank Processing Included'}
                  </span>
                </div>
                <div className="text-right rtl:text-right ltr:text-left">
                  <span className="text-3xl font-body-ar font-bold text-ink tabular-nums">
                    {data.amountSar.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                  <span className="text-sm font-semibold text-gold-ink mr-1 ml-1">
                    {isAr ? 'ر.س' : 'SAR'}
                  </span>
                </div>
              </div>
            </div>

            {/* Moyasar Form Container Card */}
            {paymentsEnabled && hasPublishableKey ? (
              !paymentConfirmationPending && (
                <div className="bg-surface rounded-2xl border border-border shadow-sm p-6 sm:p-8 space-y-6">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <h3 className="font-heading-ar font-bold text-lg text-ink flex items-center gap-2">
                        <CreditCard className="w-5 h-5 text-gold-ink" />
                        <span>{isAr ? 'خيارات الدفع الإلكتروني' : 'Payment Methods'}</span>
                      </h3>
                      <div className="flex items-center gap-1.5 text-xs text-muted">
                        <Lock className="w-3.5 h-3.5 text-success" />
                        <span>
                          {isAr ? (
                            <>
                              تشفير <span dir="ltr" className="inline-block font-mono">256-bit</span> آمن
                            </>
                          ) : (
                            <span dir="ltr">256-bit Encrypted</span>
                          )}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-muted">
                      {isAr
                        ? 'يتم السداد المباشر عبر بطاقات مدى السعودية، البطاقات الائتمانية (فيزا / ماستركارد)، أو Apple Pay'
                        : 'Pay securely via Mada, Credit Cards (Visa/Mastercard), or Apple Pay'}
                    </p>
                  </div>

                  {!verifying && !paymentConfirmationPending && (
                    <MoyasarForm
                      key={`${data.id}-${formAttemptKey}`}
                      isAr={isAr}
                      getOptions={getPaymentOptions}
                    />
                  )}

                  {/* Supported payment badges footer */}
                  <div className="pt-4 border-t border-border/40 flex items-center justify-between text-xs text-muted">
                    <span>{isAr ? 'المدفوعات الإلكترونية بواسطة ميسّر' : 'Powered by Moyasar Payments'}</span>
                    <span className="font-mono text-[11px] text-muted/70">PCI-DSS Certified</span>
                  </div>
                </div>
              )
            ) : (
              <div className="bg-surface rounded-2xl border border-border shadow-sm p-6 sm:p-8 text-center space-y-4">
                <div className="w-12 h-12 rounded-full bg-gold/10 text-gold-ink flex items-center justify-center mx-auto">
                  <Building2 className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-heading-ar font-bold text-base text-ink">
                    {isAr ? 'بوابة الدفع الإلكتروني متوقفة مؤقتاً' : 'Online Payment Temporarily Unavailable'}
                  </h3>
                  <p className="text-xs text-muted leading-relaxed max-w-md mx-auto">
                    {isAr
                      ? 'يرجى التواصل مع الإدارة المالية عبر واتساب أو الهاتف المباشر لاستكمال ترتيبات السداد المعتمدة للمكتب.'
                      : 'Please contact our billing desk via WhatsApp or direct phone to arrange approved invoice settlement.'}
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                  <a
                    href={`https://wa.me/${officialWhatsApp.replace(/[^0-9]/g, '')}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-signature text-surface text-xs font-semibold hover:bg-signature/90 transition"
                  >
                    <MessageSquare className="w-4 h-4" />
                    <span>{isAr ? 'التواصل عبر واتساب' : 'Contact via WhatsApp'}</span>
                  </a>
                  <a
                    href={`tel:${officialPhone.replace(/[^0-9+]/g, '')}`}
                    dir="ltr"
                    className="w-full sm:w-auto inline-flex items-center justify-center px-5 py-2.5 rounded-xl border border-border text-ink text-xs font-mono font-semibold hover:bg-canvas transition"
                  >
                    {officialPhone}
                  </a>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STATE C: EXPIRED OR CANCELLED */}
        {(data.status === 'cancelled' || data.isExpired) && (
          <div className="bg-surface rounded-2xl border border-border shadow-sm p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-muted/10 text-muted flex items-center justify-center mx-auto">
              <AlertCircle className="w-7 h-7" />
            </div>
            <h2 className="font-heading-ar font-bold text-xl text-ink">
              {data.status === 'cancelled'
                ? (isAr ? 'تم إلغاء طلب السداد' : 'Payment Request Cancelled')
                : (isAr ? 'انتهت صلاحية رابط السداد' : 'Payment Link Expired')}
            </h2>
            <p className="text-sm text-muted max-w-md mx-auto">
              {isAr
                ? 'طلب السداد الحالي غير متاح للمعاملة. يرجى التواصل مع إدارة شركة رياض الزهراني لتحديث الطلب أو إصدار رابط جديد.'
                : 'This payment request is no longer active. Please contact RMA Legal administration for assistance.'}
            </p>
            <div className="pt-4 flex justify-center gap-4">
              <a
                href={`tel:${officialPhone.replace(/[^0-9+]/g, '')}`}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-border text-sm font-semibold text-ink hover:bg-canvas"
              >
                <span>{isAr ? 'اتصل بالإدارة' : 'Call Office'}</span>
              </a>
              <a
                href={`https://wa.me/${officialWhatsApp.replace(/[^0-9]/g, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-success text-white text-sm font-semibold hover:bg-success/90"
              >
                <MessageSquare className="w-4 h-4" />
                <span>{isAr ? 'مراسلة عبر واتساب' : 'WhatsApp'}</span>
              </a>
            </div>
          </div>
        )}

        {/* Footer Office Contact Banner */}
        <div className="text-center text-xs text-muted/80 space-y-1 print:hidden">
          <p>
            {isAr
              ? 'شركة رياض محمد الزهراني للمحاماة والاستشارات القانونية'
              : 'Riyadh Mohammed Alzahrani Law Firm & Legal Consultations'}
          </p>
          <p>
            {isAr
              ? 'للدعم المالي والاستفسارات: '
              : 'Financial inquiries: '}
            <bdi dir="ltr" className="font-mono text-ink font-semibold">{officialPhone}</bdi>
          </p>
        </div>
      </div>
    </div>
  );
}
