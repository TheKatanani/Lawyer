import React, { Suspense } from 'react';
import { Metadata } from 'next';
import { unstable_noStore as noStore } from 'next/cache';
import { setRequestLocale } from 'next-intl/server';
import { ConsultationPaymentCallback } from '@/components/consultation/ConsultationPaymentCallback';
import { isPaymentsEnabled } from '@/server/payments/moyasar';

export const dynamic = 'force-dynamic';

interface Props {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    id?: string;
    status?: string;
    message?: string;
    consultation?: string;
    rt?: string;
  }>;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const params = await props.params;

  const {
    locale
  } = params;

  const isAr = locale === 'ar';
  return {
    title: isAr
      ? 'نتيجة سداد الاستشارة القانونية'
      : 'Consultation Payment Result',
    robots: {
      index: false,
      follow: false,
    },
  };
}

export default async function PaymentCallbackPage(props: Props) {
  const searchParams = await props.searchParams;
  const params = await props.params;

  const {
    locale
  } = params;

  noStore();
  setRequestLocale(locale);

  return (
    <div className="min-h-[70vh] py-16 px-4 bg-canvas flex items-center justify-center">
      <Suspense
        fallback={
          <div className="p-8 bg-surface border border-border rounded text-center animate-pulse text-xs text-muted">
            جارٍ التحقق من نتيجة العملية...
          </div>
        }
      >
        <ConsultationPaymentCallback
          locale={locale}
          paymentIdHint={searchParams.id || ''}
          consultationId={searchParams.consultation || ''}
          recoveryToken={searchParams.rt || ''}
          paymentsEnabled={isPaymentsEnabled()}
        />
      </Suspense>
    </div>
  );
}
