import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as handleCreateConsultation } from '@/app/api/consultations/route';
import { GET as handleGetConsultationStatus } from '@/app/api/consultations/[id]/payment-status/route';
import { POST as handleCheckoutConsultation } from '@/app/api/consultations/[id]/checkout/route';
import { POST as handleVerifyConsultation } from '@/app/api/consultations/[id]/verify-payment/route';
import { GET as handleGetInvoice } from '@/app/api/invoices/[token]/route';
import { POST as handleCheckoutInvoice } from '@/app/api/invoices/[token]/checkout/route';
import { POST as handleVerifyInvoice } from '@/app/api/invoices/[token]/verify/route';
import { POST as handleMoyasarWebhook } from '@/app/api/webhooks/moyasar/route';
import { encodeSessionPayload, SESSION_COOKIE_NAME } from '@/server/auth/session';
import {
  deleteConsultationById,
  deletePaymentRequestById,
  getConsultationById,
  getPaymentRequestById,
  saveConsultation,
  savePaymentRequest,
  updateSiteSettings,
} from '@/server/db/dal';
import { COLLECTIONS, getDb } from '@/server/db/firestore';
import { seedFirestore } from '@/server/db/seed';
import { createConsultationRecoveryToken } from '@/server/payments/recovery';
import { sealPaymentToken } from '@/server/payments/tokens';
import { clearRuntimeCaches } from '@/server/security/runtime-cache';
import { ConsultationRequest, PaymentRequest } from '@/server/types';

function makeSyntheticConsultation(overrides: Partial<ConsultationRequest> = {}): ConsultationRequest {
  const now = '2026-12-14T10:00:00.000Z';
  return {
    id: `consult-syn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    reference: `CR-2099-${Math.floor(1000 + Math.random() * 8999)}`,
    fullName: 'عميل تجريبي اصطناعي',
    phone: '+966500000123',
    serviceId: 'general',
    serviceLabelSnapshot: { ar: 'استشارة عامة', en: 'General Inquiry' },
    preferredLawyerId: null,
    preferredLawyerLabelSnapshot: null,
    preferredDate: null,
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
    createdAt: now,
    updatedAt: now,
    paymentStatus: 'unpaid',
    paymentAttemptState: 'unpaid',
    amountMinor: 50000,
    currency: 'SAR',
    ...overrides,
  };
}

function makeSyntheticInvoice(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  const id = overrides.id || `PR-2099-${Math.floor(1000 + Math.random() * 8999)}`;
  const createdAt = '2026-12-14T10:00:00.000Z';
  const token =
    overrides.token ||
    sealPaymentToken({
      id,
      clientName: 'عميل فاتورة اصطناعي',
      serviceCategory: 'استشارة تجارية',
      amountMinor: 150000,
      description: 'أتعاب تجريبية',
      createdAt,
    });
  return {
    id,
    token,
    clientName: 'عميل فاتورة اصطناعي',
    clientPhone: '+966500000456',
    serviceCategory: 'استشارة تجارية',
    amountSar: 1500,
    amountMinor: 150000,
    currency: 'SAR',
    description: 'أتعاب تجريبية',
    status: 'unpaid',
    paymentState: 'unpaid',
    createdAt,
    ...overrides,
  };
}

describe('Moyasar Unified Confirmation, Recovery & Concurrency (Emulator + Mocked Provider)', () => {
  const origPaymentsEnabled = process.env.PAYMENTS_ENABLED;
  const origSecretKey = process.env.MOYASAR_SECRET_KEY;
  const origPubKey = process.env.NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY;
  const origWebhookSecret = process.env.MOYASAR_WEBHOOK_SECRET;

  const createdConsultationIds: string[] = [];
  const createdInvoiceIds: string[] = [];

  beforeEach(async () => {
    process.env.PAYMENTS_ENABLED = 'true';
    process.env.MOYASAR_SECRET_KEY = 'sk_test_mock_only_key';
    process.env.NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY = 'pk_test_mock_only_key';
    process.env.MOYASAR_WEBHOOK_SECRET = 'wh_test_mock_secret';
    clearRuntimeCaches();
    await seedFirestore();
    await updateSiteSettings({
      paymentEnabled: true,
      paymentRequirement: 'optional',
      consultationFee: 500,
      consultationCurrency: 'SAR',
    });
  });

  afterEach(async () => {
    process.env.PAYMENTS_ENABLED = origPaymentsEnabled;
    process.env.MOYASAR_SECRET_KEY = origSecretKey;
    process.env.NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY = origPubKey;
    process.env.MOYASAR_WEBHOOK_SECRET = origWebhookSecret;
    vi.restoreAllMocks();
    for (const id of createdConsultationIds.splice(0)) {
      await deleteConsultationById(id).catch(() => {});
    }
    for (const id of createdInvoiceIds.splice(0)) {
      await deletePaymentRequestById(id).catch(() => {});
    }
  });

  it('enforces owner-only consultation recovery before reading, looking up provider, or returning receipts/WhatsApp', async () => {
    const createReq = new NextRequest('http://localhost:3000/api/consultations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.1.0.1' },
      body: JSON.stringify({
        fullName: 'سالم التجريبي',
        phone: '+966500000111',
        serviceId: 'general',
        locale: 'ar',
      }),
    });
    const createRes = await handleCreateConsultation(createReq);
    expect(createRes.status).toBe(200);
    const created = await createRes.json();
    createdConsultationIds.push(created.consultationId);

    // Must NOT leak WhatsApp link before confirmed payment or office selection
    expect(created.whatsappUrl).toBeUndefined();
    expect(typeof created.recoveryToken).toBe('string');

    let moyasarCalls = 0;
    const origFetch = globalThis.fetch.bind(globalThis);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('moyasar.com')) {
        moyasarCalls += 1;
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return origFetch(input, init);
    });

    // 1. Record ID alone is NOT authorization (401)
    const noTokenStatus = await handleGetConsultationStatus(
      new NextRequest(`http://localhost:3000/api/consultations/${created.consultationId}/payment-status`),
      { params: Promise.resolve({ id: created.consultationId }) }
    );
    expect(noTokenStatus.status).toBe(401);

    const noTokenCheckout = await handleCheckoutConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${created.consultationId}/checkout`, {
        method: 'POST',
        body: JSON.stringify({ locale: 'ar' }),
      }),
      { params: Promise.resolve({ id: created.consultationId }) }
    );
    expect(noTokenCheckout.status).toBe(401);

    const noTokenVerify = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${created.consultationId}/verify-payment`, {
        method: 'POST',
        body: JSON.stringify({ paymentId: 'pay_any' }),
      }),
      { params: Promise.resolve({ id: created.consultationId }) }
    );
    expect(noTokenVerify.status).toBe(401);

    // 2. Wrong-record token & expired token are rejected (403) even when record is already paid
    const paidConsult = makeSyntheticConsultation({
      id: 'consult-paid-owner-check',
      reference: 'CR-2099-7701',
      paymentStatus: 'paid',
      paymentAttemptState: 'paid',
      paymentId: 'pay_secret_7701',
      paidAt: '2026-12-14T10:05:00.000Z',
    });
    await saveConsultation(paidConsult);
    createdConsultationIds.push(paidConsult.id);

    const otherRecordToken = createConsultationRecoveryToken({
      consultationId: created.consultationId,
      reference: created.reference,
    });
    const wrongRecordRes = await handleGetConsultationStatus(
      new NextRequest(`http://localhost:3000/api/consultations/${paidConsult.id}/payment-status`, {
        headers: { 'x-recovery-token': otherRecordToken },
      }),
      { params: Promise.resolve({ id: paidConsult.id }) }
    );
    expect(wrongRecordRes.status).toBe(403);
    const wrongJson = await wrongRecordRes.json();
    expect(wrongJson.status).toBeUndefined();
    expect(wrongJson.receipt).toBeUndefined();

    const expiredToken = createConsultationRecoveryToken({
      consultationId: paidConsult.id,
      reference: paidConsult.reference,
      nowMs: Date.now() - 48 * 60 * 60 * 1000,
      ttlMs: 60 * 60 * 1000,
    });
    const expiredRes = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${paidConsult.id}/verify-payment`, {
        method: 'POST',
        headers: { 'x-recovery-token': expiredToken },
        body: JSON.stringify({ paymentId: 'pay_secret_7701' }),
      }),
      { params: Promise.resolve({ id: paidConsult.id }) }
    );
    expect(expiredRes.status).toBe(403);
    expect(moyasarCalls).toBe(0);

    // 3. Valid recovery token returns minimal read-only status (no PII, no receipt while unpaid)
    const validStatusRes = await handleGetConsultationStatus(
      new NextRequest(`http://localhost:3000/api/consultations/${created.consultationId}/payment-status`, {
        headers: { 'x-recovery-token': created.recoveryToken },
      }),
      { params: Promise.resolve({ id: created.consultationId }) }
    );
    expect(validStatusRes.status).toBe(200);
    const validStatusJson = await validStatusRes.json();
    expect(validStatusJson.status.state).toBe('unpaid');
    expect(validStatusJson.status.fullName).toBeUndefined();
    expect(validStatusJson.status.phone).toBeUndefined();
    expect(validStatusJson.status.receipt).toBeUndefined();
    expect(validStatusJson.status.whatsappUrl).toBeUndefined();

    // 4. Invoice lookup by raw PR ID instead of cryptographic token fails (404)
    const inv = makeSyntheticInvoice();
    await savePaymentRequest(inv);
    createdInvoiceIds.push(inv.id);
    const rawIdLookup = await handleGetInvoice(
      new NextRequest(`http://localhost:3000/api/invoices/${inv.id}`),
      { params: Promise.resolve({ token: inv.id }) }
    );
    expect(rawIdLookup.status).toBe(404);
    expect(moyasarCalls).toBe(0);
  });

  it('recovers pending consultation & invoice after refresh, settles on Check payment status, and allows retry only after terminal failure', async () => {
    const consult = makeSyntheticConsultation();
    await saveConsultation(consult);
    createdConsultationIds.push(consult.id);
    const rt = createConsultationRecoveryToken({
      consultationId: consult.id,
      reference: consult.reference,
    });

    let consultPaymentStatus: 'initiated' | 'paid' | 'failed' = 'initiated';
    let intentCounter = 0;

    const origFetch = globalThis.fetch.bind(globalThis);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.includes('moyasar.com')) return origFetch(input, init);

      if (url.endsWith('/v1/payment_intents') && init?.method === 'POST') {
        intentCounter += 1;
        return new Response(
          JSON.stringify({
            id: `pi_c_${intentCounter}`,
            status: 'created',
            client_secret: `cs_${intentCounter}`,
            amount: 50000,
            currency: 'SAR',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/v1/payment_intents/pi_c_')) {
        const payId = url.endsWith('pi_c_1') ? 'pay_c_1' : 'pay_c_2';
        return new Response(
          JSON.stringify({
            id: url.split('/').pop(),
            status: consultPaymentStatus === 'paid' ? 'paid' : 'created',
            amount: 50000,
            currency: 'SAR',
            payments: [
              {
                id: payId,
                status: consultPaymentStatus,
                amount: 50000,
                currency: 'SAR',
                metadata: { consultationId: consult.id, reference: consult.reference },
                source: { type: 'creditcard', company: 'mada', number: '4111-XXXX-1111' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/v1/payments/pay_c_')) {
        const payId = url.split('/').pop()!;
        return new Response(
          JSON.stringify({
            id: payId,
            status: consultPaymentStatus,
            amount: 50000,
            currency: 'SAR',
            metadata: { consultationId: consult.id, reference: consult.reference },
            source: { type: 'creditcard', company: 'mada', number: '4111-XXXX-1111' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ payments: [] }), { status: 200 });
    });

    // 1. Start checkout #1
    const c1 = await handleCheckoutConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/checkout`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({ locale: 'ar' }),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(c1.status).toBe(200);

    // 2. Callback reports initiated -> HTTP 202 pending, no receipt/WhatsApp
    const vPending = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/verify-payment`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({ paymentId: 'pay_c_1' }),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(vPending.status).toBe(202);
    const vPendingJson = await vPending.json();
    expect(vPendingJson.outcome).toBe('pending');
    expect(vPendingJson.receipt).toBeUndefined();
    expect(vPendingJson.whatsappUrl).toBeUndefined();

    // 3. Refresh GET recovers pending status for the SAME paymentId
    const refreshStatus = await handleGetConsultationStatus(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/payment-status`, {
        headers: { 'x-recovery-token': rt },
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    const refreshJson = await refreshStatus.json();
    expect(refreshStatus.status).toBe(200);
    expect(refreshJson.status.state).toBe('pending');
    expect(refreshJson.status.paymentId).toBe('pay_c_1');
    expect(refreshJson.status.receipt).toBeUndefined();

    // 4. While pending, second checkout & office switch are blocked (409)
    const blockedCheckout = await handleCheckoutConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/checkout`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({ locale: 'ar' }),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(blockedCheckout.status).toBe(409);

    const blockedOffice = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/verify-payment`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({ chosenMethod: 'office' }),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(blockedOffice.status).toBe(409);

    // 5. Verified terminal failure unlocks retry
    consultPaymentStatus = 'failed';
    const vFailed = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/verify-payment`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(vFailed.status).toBe(422);
    const vFailedJson = await vFailed.json();
    expect(vFailedJson.outcome).toBe('failed');

    // Retry checkout #2 now succeeds
    const c2 = await handleCheckoutConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/checkout`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({ locale: 'ar' }),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(c2.status).toBe(200);

    // Pending then Check payment status -> paid
    consultPaymentStatus = 'initiated';
    const vPending2 = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/verify-payment`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({ paymentId: 'pay_c_2' }),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(vPending2.status).toBe(202);

    consultPaymentStatus = 'paid';
    const checkStatusPaid = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/verify-payment`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(checkStatusPaid.status).toBe(200);
    const paidJson = await checkStatusPaid.json();
    expect(paidJson.outcome).toBe('paid');
    expect(paidJson.receipt.paymentId).toBe('pay_c_2');
    expect(paidJson.whatsappUrl).toContain('wa.me');
  });

  it('recovers pending invoice after refresh and retries only after confirmed failure', async () => {
    const inv = makeSyntheticInvoice();
    await savePaymentRequest(inv);
    createdInvoiceIds.push(inv.id);

    let invStatus: 'initiated' | 'failed' | 'paid' = 'initiated';
    let intentNum = 0;

    const origFetch = globalThis.fetch.bind(globalThis);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.includes('moyasar.com')) return origFetch(input, init);

      if (url.endsWith('/v1/payment_intents') && init?.method === 'POST') {
        intentNum += 1;
        return new Response(
          JSON.stringify({
            id: `pi_i_${intentNum}`,
            status: 'created',
            client_secret: `cs_i_${intentNum}`,
            amount: inv.amountMinor,
            currency: 'SAR',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/v1/payment_intents/pi_i_')) {
        const payId = url.endsWith('pi_i_1') ? 'pay_i_1' : 'pay_i_2';
        return new Response(
          JSON.stringify({
            id: url.split('/').pop(),
            status: invStatus === 'paid' ? 'paid' : 'created',
            amount: inv.amountMinor,
            currency: 'SAR',
            payments: [
              {
                id: payId,
                status: invStatus,
                amount: inv.amountMinor,
                currency: 'SAR',
                metadata: { requestId: inv.id, token: inv.token },
                source: { type: 'creditcard', company: 'visa', name: 'Test Payer', number: '4111-XXXX-1111' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/v1/payments/pay_i_')) {
        const payId = url.split('/').pop()!;
        return new Response(
          JSON.stringify({
            id: payId,
            status: invStatus,
            amount: inv.amountMinor,
            currency: 'SAR',
            metadata: { requestId: inv.id, token: inv.token },
            source: { type: 'creditcard', company: 'visa', name: 'Test Payer', number: '4111-XXXX-1111' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ payments: [] }), { status: 200 });
    });

    const co1 = await handleCheckoutInvoice(
      new NextRequest(`http://localhost:3000/api/invoices/${inv.token}/checkout`, {
        method: 'POST',
        body: JSON.stringify({ locale: 'en' }),
      }),
      { params: Promise.resolve({ token: inv.token }) }
    );
    expect(co1.status).toBe(200);

    const verPending = await handleVerifyInvoice(
      new NextRequest(`http://localhost:3000/api/invoices/${inv.token}/verify`, {
        method: 'POST',
        body: JSON.stringify({ paymentId: 'pay_i_1' }),
      }),
      { params: Promise.resolve({ token: inv.token }) }
    );
    expect(verPending.status).toBe(202);
    const verPendingJson = await verPending.json();
    expect(verPendingJson.outcome).toBe('pending');
    expect(verPendingJson.data.receipt).toBeNull();

    // Refresh GET /api/invoices/[token] recovers pending state without calling Moyasar
    const getPending = await handleGetInvoice(
      new NextRequest(`http://localhost:3000/api/invoices/${inv.token}`),
      { params: Promise.resolve({ token: inv.token }) }
    );
    const getPendingJson = await getPending.json();
    expect(getPending.status).toBe(200);
    expect(getPendingJson.data.paymentState).toBe('pending');
    expect(getPendingJson.data.pendingPaymentId).toBe('pay_i_1');
    expect(getPendingJson.data.receipt).toBeNull();

    // Blocked second checkout while pending
    const blockedCo = await handleCheckoutInvoice(
      new NextRequest(`http://localhost:3000/api/invoices/${inv.token}/checkout`, {
        method: 'POST',
        body: JSON.stringify({ locale: 'en' }),
      }),
      { params: Promise.resolve({ token: inv.token }) }
    );
    expect(blockedCo.status).toBe(409);

    // Terminal failure -> unlocks retry
    invStatus = 'failed';
    const verFailed = await handleVerifyInvoice(
      new NextRequest(`http://localhost:3000/api/invoices/${inv.token}/verify`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ token: inv.token }) }
    );
    expect(verFailed.status).toBe(422);

    const co2 = await handleCheckoutInvoice(
      new NextRequest(`http://localhost:3000/api/invoices/${inv.token}/checkout`, {
        method: 'POST',
        body: JSON.stringify({ locale: 'en' }),
      }),
      { params: Promise.resolve({ token: inv.token }) }
    );
    expect(co2.status).toBe(200);

    invStatus = 'paid';
    const verPaid = await handleVerifyInvoice(
      new NextRequest(`http://localhost:3000/api/invoices/${inv.token}/verify`, {
        method: 'POST',
        body: JSON.stringify({ paymentId: 'pay_i_2' }),
      }),
      { params: Promise.resolve({ token: inv.token }) }
    );
    expect(verPaid.status).toBe(200);
    const paidJson = await verPaid.json();
    expect(paidJson.data.status).toBe('paid');
    expect(paidJson.data.receipt.moyasarPaymentId).toBe('pay_i_2');
  });

  it('atomically allows only one active checkout on two simultaneous requests and blocks checkout racing with office booking', async () => {
    const consult1 = makeSyntheticConsultation();
    const consult2 = makeSyntheticConsultation();
    const inv = makeSyntheticInvoice();
    await Promise.all([
      saveConsultation(consult1),
      saveConsultation(consult2),
      savePaymentRequest(inv),
    ]);
    createdConsultationIds.push(consult1.id, consult2.id);
    createdInvoiceIds.push(inv.id);

    const rt1 = createConsultationRecoveryToken({ consultationId: consult1.id, reference: consult1.reference });
    const rt2 = createConsultationRecoveryToken({ consultationId: consult2.id, reference: consult2.reference });

    let consultIntentCalls = 0;
    let invoiceIntentCalls = 0;
    const origFetch = globalThis.fetch.bind(globalThis);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.includes('moyasar.com')) return origFetch(input, init);
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      if (bodyStr.includes(consult1.reference) || bodyStr.includes(consult2.reference)) {
        consultIntentCalls += 1;
      } else {
        invoiceIntentCalls += 1;
      }
      return new Response(
        JSON.stringify({
          id: `pi_race_${consultIntentCalls + invoiceIntentCalls}`,
          status: 'created',
          client_secret: 'cs_race',
          amount: 50000,
          currency: 'SAR',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    // A. Two simultaneous consultation checkout requests
    const [rA, rB] = await Promise.all([
      handleCheckoutConsultation(
        new NextRequest(`http://localhost:3000/api/consultations/${consult1.id}/checkout`, {
          method: 'POST',
          headers: { 'x-recovery-token': rt1, 'x-forwarded-for': '10.2.0.1' },
          body: JSON.stringify({ locale: 'ar' }),
        }),
        { params: Promise.resolve({ id: consult1.id }) }
      ),
      handleCheckoutConsultation(
        new NextRequest(`http://localhost:3000/api/consultations/${consult1.id}/checkout`, {
          method: 'POST',
          headers: { 'x-recovery-token': rt1, 'x-forwarded-for': '10.2.0.2' },
          body: JSON.stringify({ locale: 'ar' }),
        }),
        { params: Promise.resolve({ id: consult1.id }) }
      ),
    ]);
    const consultStatuses = [rA.status, rB.status].sort();
    expect(consultStatuses).toEqual([200, 409]);
    expect(consultIntentCalls).toBe(1);

    // B. Two simultaneous invoice checkout requests
    const [iA, iB] = await Promise.all([
      handleCheckoutInvoice(
        new NextRequest(`http://localhost:3000/api/invoices/${inv.token}/checkout`, {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.2.0.3' },
          body: JSON.stringify({ locale: 'ar' }),
        }),
        { params: Promise.resolve({ token: inv.token }) }
      ),
      handleCheckoutInvoice(
        new NextRequest(`http://localhost:3000/api/invoices/${inv.token}/checkout`, {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.2.0.4' },
          body: JSON.stringify({ locale: 'ar' }),
        }),
        { params: Promise.resolve({ token: inv.token }) }
      ),
    ]);
    expect([iA.status, iB.status].sort()).toEqual([200, 409]);
    expect(invoiceIntentCalls).toBe(1);

    // C. Checkout racing with office booking -> mutually exclusive
    const [raceCheckout, raceOffice] = await Promise.all([
      handleCheckoutConsultation(
        new NextRequest(`http://localhost:3000/api/consultations/${consult2.id}/checkout`, {
          method: 'POST',
          headers: { 'x-recovery-token': rt2, 'x-forwarded-for': '10.2.0.5' },
          body: JSON.stringify({ locale: 'ar' }),
        }),
        { params: Promise.resolve({ id: consult2.id }) }
      ),
      handleVerifyConsultation(
        new NextRequest(`http://localhost:3000/api/consultations/${consult2.id}/verify-payment`, {
          method: 'POST',
          headers: { 'x-recovery-token': rt2, 'x-forwarded-for': '10.2.0.6' },
          body: JSON.stringify({ chosenMethod: 'office' }),
        }),
        { params: Promise.resolve({ id: consult2.id }) }
      ),
    ]);
    expect([raceCheckout.status, raceOffice.status].sort()).toEqual([200, 409]);
  });

  it('binds payments strictly to target record/attempt, prevents out-of-order downgrades, deduplicates settlement, and never leaks provider errors', async () => {
    const consult = makeSyntheticConsultation({
      paymentStatus: 'pending',
      paymentAttemptState: 'pending',
      paymentIntentId: 'pi_bound_1',
    });
    await saveConsultation(consult);
    createdConsultationIds.push(consult.id);
    const rt = createConsultationRecoveryToken({
      consultationId: consult.id,
      reference: consult.reference,
    });

    let currentMockStatus: 'paid' | 'failed' | 'initiated' = 'paid';
    const origFetch = globalThis.fetch.bind(globalThis);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.includes('moyasar.com')) return origFetch(input, init);

      if (url.includes('/v1/payments/pay_foreign')) {
        return new Response(
          JSON.stringify({
            id: 'pay_foreign',
            status: 'paid',
            amount: 50000,
            currency: 'SAR',
            metadata: { consultationId: 'consult-other-record' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/v1/payments/pay_provider_500')) {
        return new Response('INTERNAL_SECRET_KEY_LEAK_XYZ', { status: 500 });
      }

      if (url.includes('/v1/payment_intents/pi_bound_1')) {
        return new Response(
          JSON.stringify({
            id: 'pi_bound_1',
            status: currentMockStatus === 'paid' ? 'paid' : 'created',
            amount: 50000,
            currency: 'SAR',
            payments: [
              {
                id: 'pay_bound_1',
                status: currentMockStatus,
                amount: 50000,
                currency: 'SAR',
                metadata: { consultationId: consult.id, reference: consult.reference },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/v1/payments/pay_bound_1')) {
        return new Response(
          JSON.stringify({
            id: 'pay_bound_1',
            status: currentMockStatus,
            amount: 50000,
            currency: 'SAR',
            metadata: { consultationId: consult.id, reference: consult.reference },
            source: { type: 'creditcard', company: 'mada', number: '4111-XXXX-9999' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ payments: [] }), { status: 200 });
    });

    // 1. Foreign paymentId is rejected (422) and leaves consultation pending
    const foreignRes = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/verify-payment`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({ paymentId: 'pay_foreign' }),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(foreignRes.status).toBe(422);

    // 2. Transient provider 500 does not leak raw error body and stays pending (202)
    const errRes = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/verify-payment`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({ paymentId: 'pay_provider_500' }),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(errRes.status).toBe(202);
    const errText = await errRes.text();
    expect(errText).not.toContain('INTERNAL_SECRET_KEY_LEAK_XYZ');

    // 3. Concurrent verify + webhook settle idempotently (only 1 audit log & 1 history settlement entry)
    currentMockStatus = 'paid';
    const [verifyWin, webhookWin] = await Promise.all([
      handleVerifyConsultation(
        new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/verify-payment`, {
          method: 'POST',
          headers: { 'x-recovery-token': rt, 'x-forwarded-for': '10.3.0.1' },
          body: JSON.stringify({ paymentId: 'pay_bound_1' }),
        }),
        { params: Promise.resolve({ id: consult.id }) }
      ),
      handleMoyasarWebhook(
        new NextRequest('http://localhost:3000/api/webhooks/moyasar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.3.0.2' },
          body: JSON.stringify({
            type: 'payment_paid',
            secret_token: 'wh_test_mock_secret',
            data: { id: 'pay_bound_1', metadata: { consultationId: consult.id } },
          }),
        })
      ),
    ]);
    expect(verifyWin.status).toBe(200);
    expect(webhookWin.status).toBe(200);

    const saved = await getConsultationById(consult.id);
    expect(saved?.paymentStatus).toBe('paid');
    expect(saved?.history.filter((h) => h.action.includes('SETTLED') || h.action.includes('VERIFIED')).length).toBe(1);

    const auditSnap = await getDb()
      .collection(COLLECTIONS.auditLogs)
      .where('targetId', '==', consult.id)
      .get();
    expect(auditSnap.size).toBe(1);

    // 4. Out-of-order failed/initiated confirmation & office switch CANNOT downgrade paid record
    currentMockStatus = 'failed';
    const lateFail = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/verify-payment`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({ paymentId: 'pay_bound_1' }),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(lateFail.status).toBe(200);
    const lateFailJson = await lateFail.json();
    expect(lateFailJson.outcome).toBe('paid');

    const lateOffice = await handleVerifyConsultation(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/verify-payment`, {
        method: 'POST',
        headers: { 'x-recovery-token': rt },
        body: JSON.stringify({ chosenMethod: 'office' }),
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(lateOffice.status).toBe(409);

    const afterOutOfOrder = await getConsultationById(consult.id);
    expect(afterOutOfOrder?.paymentStatus).toBe('paid');
    expect(afterOutOfOrder?.paymentId).toBe('pay_bound_1');

    // Admin session can also read status recovery cleanly
    const adminCookie = `${SESSION_COOKIE_NAME}=${encodeSessionPayload('admin-rma-01', 'admin@rma-law.sa', 'admin')}`;
    const adminStatusRes = await handleGetConsultationStatus(
      new NextRequest(`http://localhost:3000/api/consultations/${consult.id}/payment-status`, {
        headers: { Cookie: adminCookie },
      }),
      { params: Promise.resolve({ id: consult.id }) }
    );
    expect(adminStatusRes.status).toBe(200);
    const adminStatusJson = await adminStatusRes.json();
    expect(adminStatusJson.status.state).toBe('paid');
    expect(adminStatusJson.status.receipt.paymentId).toBe('pay_bound_1');
  });

  it('stops webhook processing with zero provider calls or DB writes when payments are disabled', async () => {
    const consult = makeSyntheticConsultation({
      paymentStatus: 'pending',
      paymentAttemptState: 'pending',
      paymentIntentId: 'pi_disabled_wh_1',
      pendingPaymentId: 'pay_disabled_wh_1',
    });
    const invoice = makeSyntheticInvoice({
      status: 'unpaid',
      paymentState: 'pending',
      paymentIntentId: 'pi_disabled_inv_1',
      pendingPaymentId: 'pay_disabled_inv_1',
    });
    await saveConsultation(consult);
    await savePaymentRequest(invoice);
    createdConsultationIds.push(consult.id);
    createdInvoiceIds.push(invoice.id);

    const origFetch = globalThis.fetch.bind(globalThis);
    let moyasarFetchCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('moyasar.com')) {
        moyasarFetchCalls += 1;
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return origFetch(input, init);
    });

    process.env.PAYMENTS_ENABLED = 'false';

    const consultRes = await handleMoyasarWebhook(
      new NextRequest('http://localhost:3000/api/webhooks/moyasar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.0.1' },
        body: JSON.stringify({
          type: 'payment_paid',
          secret_token: 'wh_test_mock_secret',
          data: { id: 'pay_disabled_wh_1', metadata: { consultationId: consult.id } },
        }),
      })
    );
    expect(consultRes.status).toBe(503);

    const invoiceRes = await handleMoyasarWebhook(
      new NextRequest('http://localhost:3000/api/webhooks/moyasar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.0.2' },
        body: JSON.stringify({
          type: 'payment_paid',
          secret_token: 'wh_test_mock_secret',
          data: { id: 'pay_disabled_inv_1', metadata: { token: invoice.token, requestId: invoice.id } },
        }),
      })
    );
    expect(invoiceRes.status).toBe(503);
    expect(moyasarFetchCalls).toBe(0);

    const savedConsult = await getConsultationById(consult.id);
    const savedInvoice = await getPaymentRequestById(invoice.id);
    expect(savedConsult?.paymentStatus).toBe('pending');
    expect(savedConsult?.status).toBe('pending');
    expect(savedConsult?.history).toHaveLength(0);
    expect(savedInvoice?.status).toBe('unpaid');
    expect(savedInvoice?.paymentState).toBe('pending');
  });

  it('fails closed when webhook secret is missing or event secret_token cannot be authenticated', async () => {
    const consult = makeSyntheticConsultation({
      paymentStatus: 'pending',
      paymentAttemptState: 'pending',
      paymentIntentId: 'pi_auth_wh_1',
      pendingPaymentId: 'pay_auth_wh_1',
    });
    await saveConsultation(consult);
    createdConsultationIds.push(consult.id);

    const origFetch = globalThis.fetch.bind(globalThis);
    let moyasarFetchCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('moyasar.com')) {
        moyasarFetchCalls += 1;
        return new Response(
          JSON.stringify({
            id: 'pay_auth_wh_1',
            status: 'paid',
            amount: 50000,
            currency: 'SAR',
            metadata: { consultationId: consult.id },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(input, init);
    });

    // 1. Missing or blank MOYASAR_WEBHOOK_SECRET fails closed (503) even with matching/nonempty payload
    for (const secretVal of [undefined, '', '   ']) {
      if (secretVal === undefined) {
        delete process.env.MOYASAR_WEBHOOK_SECRET;
      } else {
        process.env.MOYASAR_WEBHOOK_SECRET = secretVal;
      }
      const res = await handleMoyasarWebhook(
        new NextRequest('http://localhost:3000/api/webhooks/moyasar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.1.1' },
          body: JSON.stringify({
            type: 'payment_paid',
            secret_token: 'wh_test_mock_secret',
            data: { id: 'pay_auth_wh_1', metadata: { consultationId: consult.id } },
          }),
        })
      );
      expect(res.status).toBe(503);
    }

    // 2. Configured secret rejects omitted, empty, non-string, and wrong secret_token with 401
    process.env.MOYASAR_WEBHOOK_SECRET = 'wh_test_mock_secret';
    const invalidAuthBodies = [
      { type: 'payment_paid', data: { id: 'pay_auth_wh_1', metadata: { consultationId: consult.id } } },
      { type: 'payment_paid', secret_token: '', data: { id: 'pay_auth_wh_1', metadata: { consultationId: consult.id } } },
      { type: 'payment_paid', secret_token: null, data: { id: 'pay_auth_wh_1', metadata: { consultationId: consult.id } } },
      { type: 'payment_paid', secret_token: 12345, data: { id: 'pay_auth_wh_1', metadata: { consultationId: consult.id } } },
      { type: 'payment_paid', secret_token: 'wrong_secret', data: { id: 'pay_auth_wh_1', metadata: { consultationId: consult.id } } },
      { type: 'webhook_verification', data: { verification_code: '482913' } },
    ];
    for (let i = 0; i < invalidAuthBodies.length; i++) {
      const res = await handleMoyasarWebhook(
        new NextRequest('http://localhost:3000/api/webhooks/moyasar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.9.2.${i + 1}` },
          body: JSON.stringify(invalidAuthBodies[i]),
        })
      );
      expect(res.status).toBe(401);
    }

    // 3. Non-object JSON payloads reject cleanly with 400
    for (const badRaw of ['null', '[]']) {
      const res = await handleMoyasarWebhook(
        new NextRequest('http://localhost:3000/api/webhooks/moyasar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.3.1' },
          body: badRaw,
        })
      );
      expect(res.status).toBe(400);
    }

    // 4. Authenticated webhook_verification succeeds cleanly without hitting Moyasar or DB
    const verifyEventRes = await handleMoyasarWebhook(
      new NextRequest('http://localhost:3000/api/webhooks/moyasar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.4.1' },
        body: JSON.stringify({
          type: 'webhook_verification',
          secret_token: 'wh_test_mock_secret',
          data: { verification_code: '482913' },
        }),
      })
    );
    expect(verifyEventRes.status).toBe(200);
    const verifyEventJson = await verifyEventRes.json();
    expect(verifyEventJson).toEqual({ ok: true, ignoredType: 'webhook_verification' });

    expect(moyasarFetchCalls).toBe(0);
    const untouched = await getConsultationById(consult.id);
    expect(untouched?.paymentStatus).toBe('pending');
    expect(untouched?.status).toBe('pending');
    expect(untouched?.history).toHaveLength(0);
  });
});
