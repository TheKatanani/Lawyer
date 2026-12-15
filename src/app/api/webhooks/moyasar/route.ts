import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  getConsultationById,
  getPaymentRequestById,
  getPaymentRequestByToken,
  getSiteSettingsOrNull,
} from '@/server/db/dal';
import {
  settleConsultationInTransaction,
  settleInvoiceInTransaction,
  verifyMoyasarPaymentBinding,
} from '@/server/payments/confirmation';
import {
  fetchMoyasarPayment,
  isPaymentsEnabled,
  PaymentVerificationError,
} from '@/server/payments/moyasar';
import { checkRateLimit, getClientIp } from '@/server/security/rate-limit';

export const runtime = 'nodejs';

function timingSafeSecretCheck(givenSecret: string, expectedSecret: string): boolean {
  try {
    const givenBuf = Buffer.from(givenSecret, 'utf8');
    const expectedBuf = Buffer.from(expectedSecret, 'utf8');
    if (givenBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(givenBuf, expectedBuf);
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);

    // 1. Webhook rate limit (60 requests/min per IP)
    const rl = checkRateLimit(`webhook_moyasar:${ip}`, 60, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many requests' },
        { status: 429, headers: { 'Retry-After': String(rl.resetInSeconds) } }
      );
    }

    // 2. Fail closed immediately when online payments are disabled
    if (!isPaymentsEnabled()) {
      return NextResponse.json(
        { error: 'Online payments are currently disabled.' },
        { status: 503 }
      );
    }

    // 3. Require configured webhook shared secret (fail closed if missing/blank)
    const configuredSecret = process.env.MOYASAR_WEBHOOK_SECRET?.trim();
    if (!configuredSecret) {
      return NextResponse.json(
        { error: 'Webhook verification is not configured.' },
        { status: 503 }
      );
    }

    const raw = await req.text();

    if (Buffer.byteLength(raw) > 64000) {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    }

    let event: any;
    try {
      event = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      return NextResponse.json({ error: 'Invalid webhook payload' }, { status: 400 });
    }

    // 4. Constant-time Moyasar secret_token verification (reject missing, non-string, empty, or mismatched tokens)
    const givenSecret = typeof event.secret_token === 'string' ? event.secret_token : '';
    if (!givenSecret || !timingSafeSecretCheck(givenSecret, configuredSecret)) {
      return NextResponse.json({ error: 'Unauthorized webhook request' }, { status: 401 });
    }

    if (event.type !== 'payment_paid' && event.type !== 'payment_captured') {
      return NextResponse.json({ ok: true, ignoredType: event.type });
    }

    const paymentId = event.data?.id;
    if (!paymentId || typeof paymentId !== 'string') {
      return NextResponse.json({ ok: true, note: 'No payment id in payload' });
    }

    // 3. Fetch verified payment details directly from Moyasar
    const payment = await fetchMoyasarPayment(paymentId);
    if (payment.status !== 'paid' && payment.status !== 'captured') {
      return NextResponse.json({ ok: true, note: 'Payment is not settled' });
    }

    // A. Ad-Hoc Payment Request (Token or RequestId)
    const requestToken = payment.metadata?.token || event.data?.metadata?.token;
    const requestId = payment.metadata?.requestId || event.data?.metadata?.requestId;

    let pr = typeof requestToken === 'string' ? await getPaymentRequestByToken(requestToken) : null;
    if (!pr && typeof requestId === 'string') {
      pr = await getPaymentRequestById(requestId);
    }

    if (pr) {
      if (pr.status === 'paid') {
        return NextResponse.json({ ok: true, alreadySettled: true, paymentRequestId: pr.id });
      }

      try {
        await verifyMoyasarPaymentBinding({
          payment,
          kind: 'invoice',
          recordId: pr.id,
          recordTokenOrRef: pr.token,
          storedIntentId: pr.paymentIntentId,
          pendingPaymentId: pr.pendingPaymentId,
        });
      } catch (err) {
        if (err instanceof PaymentVerificationError) {
          return NextResponse.json({ ok: false, error: err.message }, { status: err.statusCode });
        }
        throw err;
      }

      if (payment.amount === pr.amountMinor && payment.currency.toUpperCase() === 'SAR') {
        const { settledNow } = await settleInvoiceInTransaction({
          seedPr: pr,
          payment,
        });
        if (!settledNow) {
          return NextResponse.json({ ok: true, alreadySettled: true, paymentRequestId: pr.id });
        }
        return NextResponse.json({ ok: true, settled: true, paymentRequestId: pr.id });
      }

      return NextResponse.json({ ok: false, error: 'Payment amount or currency mismatch' }, { status: 400 });
    }

    // B. Consultation Booking
    const consultationId = payment.metadata?.consultationId || event.data?.metadata?.consultationId;
    if (typeof consultationId === 'string' && consultationId) {
      const settings = await getSiteSettingsOrNull();
      const consultation = await getConsultationById(consultationId);
      if (!consultation) {
        return NextResponse.json({ ok: true, note: 'No matching consultation found in store' });
      }

      if (consultation.paymentStatus === 'paid') {
        return NextResponse.json({ ok: true, alreadySettled: true, consultationId });
      }

      try {
        await verifyMoyasarPaymentBinding({
          payment,
          kind: 'consultation',
          recordId: consultation.id,
          recordTokenOrRef: consultation.reference,
          storedIntentId: consultation.paymentIntentId,
          pendingPaymentId: consultation.pendingPaymentId,
        });
      } catch (err) {
        if (err instanceof PaymentVerificationError) {
          return NextResponse.json({ ok: false, error: err.message }, { status: err.statusCode });
        }
        throw err;
      }

      const expectedMinor =
        consultation.amountMinor || Math.round((settings?.consultationFee || 500) * 100);
      if (payment.currency.toUpperCase() !== 'SAR' || payment.amount < expectedMinor) {
        return NextResponse.json(
          { ok: false, error: 'Consultation payment amount or currency mismatch' },
          { status: 400 }
        );
      }

      const { settledNow } = await settleConsultationInTransaction({
        consultationId: consultation.id,
        payment,
        sourceAction: 'CONSULTATION_PAYMENT_SETTLED_VIA_WEBHOOK',
        actorEmail: 'webhook/moyasar',
      });

      if (!settledNow) {
        return NextResponse.json({ ok: true, alreadySettled: true, consultationId });
      }

      return NextResponse.json({ ok: true, settled: true, consultationId });
    }

    return NextResponse.json({ ok: true, note: 'No matching transaction found in store' });
  } catch {
    console.error('[MOYASAR_WEBHOOK_ERROR]');
    return NextResponse.json(
      { error: 'Webhook processing failed.' },
      { status: 500 }
    );
  }
}
