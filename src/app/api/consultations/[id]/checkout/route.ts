import { NextRequest, NextResponse } from 'next/server';
import { getConsultationById, getSiteSettingsOrNull } from '@/server/db/dal';
import {
  acquireConsultationCheckoutLock,
  buildMinimalConsultationStatus,
  finalizeConsultationCheckoutIntent,
  releaseConsultationCheckoutLock,
} from '@/server/payments/confirmation';
import {
  createMoyasarPaymentIntent,
  isPaymentsEnabled,
  PaymentVerificationError,
} from '@/server/payments/moyasar';
import {
  authorizeConsultationAccess,
  extractRecoveryTokenFromRequest,
  isConsultationTokenBoundToRecord,
} from '@/server/payments/recovery';
import { checkRateLimit, getClientIp } from '@/server/security/rate-limit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const ip = getClientIp(req);
  const rl = checkRateLimit(`consult_checkout:${ip}`, 15, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a minute.' },
      { status: 429, headers: { 'Retry-After': String(rl.resetInSeconds) } }
    );
  }

  const consultationId = params.id;
  const rawBody = await req.json().catch(() => ({}));

  // Enforce ownership/scoped recovery token BEFORE reading status, checking provider, or writing anything.
  const auth = await authorizeConsultationAccess(req, consultationId, rawBody?.recoveryToken);
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const existingRecord = await getConsultationById(consultationId);
  if (!existingRecord || !isConsultationTokenBoundToRecord(auth, existingRecord)) {
    return NextResponse.json({ error: 'Consultation record not found.' }, { status: 404 });
  }

  if (!isPaymentsEnabled()) {
    return NextResponse.json({ error: 'Online payments are currently disabled.' }, { status: 503 });
  }

  const settings = await getSiteSettingsOrNull();
  const lock = await acquireConsultationCheckoutLock(consultationId);

  if (lock.status === 'not_found') {
    return NextResponse.json({ error: 'Consultation record not found.' }, { status: 404 });
  }

  if (lock.status === 'already_paid') {
    return NextResponse.json(
      {
        error: 'Consultation fee has already been paid.',
        alreadyPaid: true,
        paymentId: lock.consultation.paymentId || null,
        status: buildMinimalConsultationStatus(lock.consultation, settings),
      },
      { status: 409 }
    );
  }

  if (lock.status === 'office_selected') {
    return NextResponse.json(
      {
        error: 'Office payment has already been selected for this consultation.',
        officeSelected: true,
        status: buildMinimalConsultationStatus(lock.consultation, settings),
      },
      { status: 409 }
    );
  }

  if (lock.status === 'pending') {
    return NextResponse.json(
      {
        error: 'A payment attempt is already pending confirmation for this consultation.',
        paymentPending: true,
        paymentId: lock.paymentId,
        status: buildMinimalConsultationStatus(lock.consultation, settings),
      },
      { status: 409 }
    );
  }

  const locale = rawBody?.locale === 'en' ? 'en' : 'ar';
  const feeMinor =
    lock.consultation.amountMinor || Math.round((settings?.consultationFee || 500) * 100);
  const recoveryToken = extractRecoveryTokenFromRequest(req, rawBody?.recoveryToken);
  const origin = new URL(req.url).origin;
  const rtSuffix = recoveryToken ? `&rt=${encodeURIComponent(recoveryToken)}` : '';
  const callbackUrl = `${origin}/${locale}/consultation/callback?consultation=${encodeURIComponent(consultationId)}${rtSuffix}`;

  try {
    const intent = await createMoyasarPaymentIntent({
      amountMinor: feeMinor,
      currency: lock.consultation.currency || settings?.consultationCurrency || 'SAR',
      description: `RMA Legal Consultation ${lock.consultation.reference}`,
      callbackUrl,
      metadata: {
        consultationId: lock.consultation.id,
        reference: lock.consultation.reference,
      },
    });

    await finalizeConsultationCheckoutIntent(consultationId, lock.nonce, intent.id);

    return NextResponse.json({
      success: true,
      paymentIntent: {
        id: intent.id,
        client_secret: intent.client_secret,
      },
    });
  } catch (err: any) {
    await releaseConsultationCheckoutLock(consultationId, lock.nonce, lock.prevAttemptState);
    if (err instanceof PaymentVerificationError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: 'Failed to prepare payment checkout.' },
      { status: 500 }
    );
  }
}
