import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getConsultationById, getSiteSettingsOrNull } from '@/server/db/dal';
import {
  buildMinimalConsultationStatus,
  confirmConsultationPayment,
  selectConsultationOfficePayment,
} from '@/server/payments/confirmation';
import { isPaymentsEnabled, PaymentVerificationError } from '@/server/payments/moyasar';
import {
  authorizeConsultationAccess,
  isConsultationTokenBoundToRecord,
} from '@/server/payments/recovery';
import { checkRateLimit, getClientIp } from '@/server/security/rate-limit';

export const dynamic = 'force-dynamic';

const VerifyConsultationPaymentSchema = z.object({
  paymentId: z.string().trim().min(1).max(120).optional(),
  chosenMethod: z.enum(['office', 'online']).optional(),
  recoveryToken: z.string().trim().min(1).max(1024).optional(),
});

interface Params {
  params: Promise<{
    id: string;
  }>;
}

export async function POST(req: NextRequest, props: Params) {
  const params = await props.params;

  const {
    id
  } = params;

  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`consult_verify:${ip}`, 30, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many requests. Please wait a minute.' },
        { status: 429, headers: { 'Retry-After': String(rl.resetInSeconds) } }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = VerifyConsultationPaymentSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid payment verification payload.' }, { status: 400 });
    }
    const { paymentId, chosenMethod, recoveryToken } = parsed.data;

    // Enforce ownership/scoped recovery token BEFORE reading status, looking up provider, or writing anything.
    const auth = await authorizeConsultationAccess(req, id, recoveryToken);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const consultation = await getConsultationById(id);
    if (!consultation || !isConsultationTokenBoundToRecord(auth, consultation)) {
      return NextResponse.json({ error: 'Consultation record not found.' }, { status: 404 });
    }

    const settings = await getSiteSettingsOrNull();

    // Handle "pay at office" choice atomically (blocked if paid or pending online attempt)
    if (chosenMethod === 'office') {
      const officeRes = await selectConsultationOfficePayment(id);
      if (officeRes.status === 'not_found') {
        return NextResponse.json({ error: 'Consultation record not found.' }, { status: 404 });
      }
      if (officeRes.status === 'already_paid') {
        return NextResponse.json(
          {
            error: 'Consultation fee has already been paid online.',
            alreadyPaid: true,
            status: buildMinimalConsultationStatus(officeRes.consultation, settings),
          },
          { status: 409 }
        );
      }
      if (officeRes.status === 'pending') {
        return NextResponse.json(
          {
            error: 'Cannot switch to office payment while an online payment confirmation is pending.',
            paymentPending: true,
            status: buildMinimalConsultationStatus(officeRes.consultation, settings),
          },
          { status: 409 }
        );
      }

      const statusPayload = buildMinimalConsultationStatus(officeRes.consultation, settings);
      return NextResponse.json({
        success: true,
        outcome: 'office',
        status: statusPayload,
        whatsappUrl: statusPayload.whatsappUrl,
        message: 'Pay at office recorded successfully.',
      });
    }

    if (!isPaymentsEnabled()) {
      return NextResponse.json(
        { error: 'Online payments are currently disabled.' },
        { status: 503 }
      );
    }

    const result = await confirmConsultationPayment({
      consultation,
      paymentIdHint: paymentId,
    });

    if (result.outcome === 'paid') {
      return NextResponse.json({
        success: true,
        outcome: 'paid',
        alreadyProcessed: Boolean(result.alreadyProcessed),
        status: result.status,
        receipt: result.status.receipt,
        whatsappUrl: result.status.whatsappUrl,
      });
    }

    if (result.outcome === 'pending') {
      return NextResponse.json(
        {
          success: false,
          outcome: 'pending',
          status: result.status,
          message: result.message,
        },
        { status: 202 }
      );
    }

    if (result.outcome === 'failed') {
      return NextResponse.json(
        {
          success: false,
          outcome: 'failed',
          status: result.status,
          error: result.message,
        },
        { status: 422 }
      );
    }

    if (result.outcome === 'office' || result.outcome === 'waived') {
      return NextResponse.json({
        success: true,
        outcome: result.outcome,
        status: result.status,
        whatsappUrl: result.status.whatsappUrl,
      });
    }

    return NextResponse.json(
      {
        success: false,
        outcome: 'unpaid',
        status: result.status,
        error: 'Valid Moyasar payment ID or active attempt is required.',
      },
      { status: 400 }
    );
  } catch (err: any) {
    if (err instanceof PaymentVerificationError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      { error: 'Payment verification failed.' },
      { status: 500 }
    );
  }
}
