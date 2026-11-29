import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { formatPaymentMethodLabel } from '@/lib/payment-labels';
import { buildPdfFromJpegBytes } from '@/lib/receipt-pdf';
import {
  getMoyasarMode,
  getMoyasarPublishableKey,
  getMoyasarSecretKey,
  isMoyasarTestMode,
  PaymentVerificationError,
} from '@/server/payments/moyasar';
import { POST as handleVerifyConsultation } from '@/app/api/consultations/[id]/verify-payment/route';
import { deleteConsultationById, saveConsultation } from '@/server/db/dal';
import { seedFirestore } from '@/server/db/seed';
import { ConsultationRequest } from '@/server/types';

describe('Friendly payment labels, PDF receipt binary & 3DS callback WhatsApp handoff', () => {
  const origPaymentsEnabled = process.env.PAYMENTS_ENABLED;
  const origSecretKey = process.env.MOYASAR_SECRET_KEY;

  beforeEach(async () => {
    process.env.PAYMENTS_ENABLED = 'true';
    process.env.MOYASAR_SECRET_KEY = 'sk_test_unit_mock_secret';
    await seedFirestore();
  });

  afterEach(async () => {
    process.env.PAYMENTS_ENABLED = origPaymentsEnabled;
    process.env.MOYASAR_SECRET_KEY = origSecretKey;
    vi.restoreAllMocks();
    await deleteConsultationById('consult-callback-qa').catch(() => {});
  });

  it('replaces raw gateway method codes like CREDITCARD with friendly localized labels', () => {
    expect(formatPaymentMethodLabel('CREDITCARD', 'ar')).toBe('بطاقة ائتمانية');
    expect(formatPaymentMethodLabel('creditcard', 'en')).toBe('Credit Card');
    expect(formatPaymentMethodLabel('MADA', 'ar')).toBe('بطاقة مدى');
    expect(formatPaymentMethodLabel('mada', 'en')).toBe('Mada');
    expect(formatPaymentMethodLabel('applepay', 'ar')).toBe('Apple Pay');
    expect(formatPaymentMethodLabel('office_cash', 'en')).toBe('Office / Cash');
  });

  it('builds a valid single-page PDF-1.4 document wrapping JPEG bytes', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const pdf = buildPdfFromJpegBytes(fakeJpeg, 1240, 1754);
    const pdfAscii = Buffer.from(pdf).toString('latin1');

    expect(pdfAscii.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfAscii).toContain('/Subtype /Image');
    expect(pdfAscii).toContain('/Filter /DCTDecode');
    expect(pdfAscii).toContain('/Width 1240 /Height 1754');
    expect(pdfAscii).toContain('xref');
    expect(pdfAscii.trim().endsWith('%%EOF')).toBe(true);
  });

  it('returns whatsappUrl and full receipt data from consultation verify-payment for 3DS callback', async () => {
    const c: ConsultationRequest = {
      id: 'consult-callback-qa',
      reference: 'CR-2026-8888',
      fullName: 'سعد العتيبي',
      phone: '+966550001234',
      serviceId: 'commercial-corporate',
      serviceLabelSnapshot: { ar: 'الشركات والقانون التجاري', en: 'Commercial & Corporate' },
      preferredLawyerId: null,
      preferredLawyerLabelSnapshot: null,
      preferredDate: '2026-12-10',
      assignedLawyerId: null,
      scheduledAt: null,
      appointmentTimezone: 'Asia/Riyadh',
      meetingType: null,
      meetingLink: null,
      meetingAddress: null,
      status: 'pending',
      locale: 'ar',
      sourcePage: '/ar/consultation',
      notes: [],
      history: [],
      createdAt: '2026-11-29T10:00:00Z',
      updatedAt: '2026-11-29T10:00:00Z',
      amountMinor: 50000,
      currency: 'SAR',
      paymentStatus: 'unpaid',
    };
    await saveConsultation(c);

    const origFetch = globalThis.fetch.bind(globalThis);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.includes('moyasar.com')) return origFetch(input, init);
      return new Response(
        JSON.stringify({
          id: 'pay_3ds_999',
          status: 'paid',
          amount: 50000,
          currency: 'SAR',
          created_at: '2026-11-29T10:05:00Z',
          metadata: { consultationId: c.id },
          source: { type: 'creditcard', company: 'visa' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const req1 = new NextRequest(`http://localhost:3000/api/consultations/${c.id}/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId: 'pay_3ds_999' }),
    });
    const res1 = await handleVerifyConsultation(req1, { params: { id: c.id } });
    const body1 = await res1.json();

    expect(res1.status).toBe(200);
    expect(body1.whatsappUrl).toContain('https://wa.me/');
    expect(body1.whatsappUrl).toContain(encodeURIComponent('CR-2026-8888'));
    expect(body1.receipt.method).toBe('creditcard');
    expect(body1.receipt.clientName).toBe('سعد العتيبي');
    expect(body1.receipt.amountSar).toBe(500);

    // Repeat call remains idempotent and preserves whatsappUrl + receipt
    const req2 = new NextRequest(`http://localhost:3000/api/consultations/${c.id}/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId: 'pay_3ds_999' }),
    });
    const res2 = await handleVerifyConsultation(req2, { params: { id: c.id } });
    const body2 = await res2.json();
    expect(res2.status).toBe(200);
    expect(body2.alreadyProcessed).toBe(true);
    expect(body2.whatsappUrl).toBe(body1.whatsappUrl);
  });

  it('controls Moyasar test vs live mode strictly via env flags and rejects mismatched keys', async () => {
    const origMode = process.env.MOYASAR_MODE;
    const origTestMode = process.env.MOYASAR_TEST_MODE;
    const origTestPub = process.env.NEXT_PUBLIC_MOYASAR_TEST_PUBLISHABLE_KEY;
    const origLivePub = process.env.NEXT_PUBLIC_MOYASAR_LIVE_PUBLISHABLE_KEY;
    const origLiveSec = process.env.MOYASAR_LIVE_SECRET_KEY;

    try {
      delete process.env.MOYASAR_MODE;
      delete process.env.MOYASAR_TEST_MODE;
      expect(getMoyasarMode()).toBe('test');
      expect(isMoyasarTestMode()).toBe(true);

      process.env.NEXT_PUBLIC_MOYASAR_TEST_PUBLISHABLE_KEY = 'pk_test_env_only';
      process.env.NEXT_PUBLIC_MOYASAR_LIVE_PUBLISHABLE_KEY = 'pk_live_env_only';
      process.env.MOYASAR_LIVE_SECRET_KEY = 'sk_live_env_only';

      expect(await getMoyasarPublishableKey()).toBe('pk_test_env_only');

      // Flipping only MOYASAR_MODE switches cleanly to live keys
      process.env.MOYASAR_MODE = 'live';
      expect(isMoyasarTestMode()).toBe(false);
      expect(await getMoyasarPublishableKey()).toBe('pk_live_env_only');
      expect(await getMoyasarSecretKey()).toBe('sk_live_env_only');

      // Guard: generic pk_test_/sk_test_ rejected under MOYASAR_MODE=live
      delete process.env.MOYASAR_LIVE_SECRET_KEY;
      process.env.MOYASAR_SECRET_KEY = 'sk_test_mismatch';
      await expect(getMoyasarSecretKey()).rejects.toThrow(PaymentVerificationError);
    } finally {
      process.env.MOYASAR_MODE = origMode;
      process.env.MOYASAR_TEST_MODE = origTestMode;
      process.env.NEXT_PUBLIC_MOYASAR_TEST_PUBLISHABLE_KEY = origTestPub;
      process.env.NEXT_PUBLIC_MOYASAR_LIVE_PUBLISHABLE_KEY = origLivePub;
      process.env.MOYASAR_LIVE_SECRET_KEY = origLiveSec;
    }
  });
});
