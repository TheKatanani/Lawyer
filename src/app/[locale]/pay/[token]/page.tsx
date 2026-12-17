import React from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { getPaymentRequestByToken, getSiteSettings } from '@/server/db/dal';
import { buildMinimalInvoiceData } from '@/server/payments/confirmation';
import { getMoyasarPublishableKey, isPaymentsEnabled } from '@/server/payments/moyasar';
import { PaymentRequestView } from '@/components/payment/PaymentRequestView';

export const dynamic = 'force-dynamic';

export async function generateMetadata(
  props: {
    params: Promise<{ locale: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;

  const {
    locale
  } = params;

  const isAr = locale === 'ar';
  return {
    title: isAr ? 'بوابة السداد الإلكتروني' : 'Electronic Payment Request',
    description: isAr
      ? 'صفحة سداد طلب الأتعاب والخدمات القانونية عبر بوابة شركة رياض محمد الزهراني للمحاماة.'
      : 'Secure legal fee payment portal for Riyadh Mohammed Alzahrani Law Firm.',
    robots: {
      index: false,
      follow: false,
    },
  };
}

export default async function PaymentPage(
  props: {
    params: Promise<{ locale: string; token: string }>;
  }
) {
  const params = await props.params;

  const {
    locale,
    token
  } = params;

  setRequestLocale(locale);

  const pr = await getPaymentRequestByToken(token);
  if (!pr) {
    notFound();
  }

  const sanitizedData = buildMinimalInvoiceData(pr);
  const settings = await getSiteSettings();
  const paymentsEnabled = isPaymentsEnabled();
  const publishableKey = paymentsEnabled ? await getMoyasarPublishableKey() : '';
  const applePayEnabled = paymentsEnabled && (settings.applePayEnabled ?? false);
  const officialPhone = settings.phone || '+966 55 777 5504';
  const officialWhatsApp = settings.whatsapp || '+966 55 777 5504';

  return (
    <PaymentRequestView
      initialData={sanitizedData}
      locale={locale}
      paymentsEnabled={paymentsEnabled}
      publishableKey={publishableKey}
      applePayEnabled={applePayEnabled}
      officialPhone={officialPhone}
      officialWhatsApp={officialWhatsApp}
    />
  );
}
