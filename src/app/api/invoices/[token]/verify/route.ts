import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getPaymentRequestByToken } from '@/server/db/dal';
import { confirmInvoicePayment } from '@/server/payments/confirmation';
import { isPaymentsEnabled, PaymentVerificationError } from '@/server/payments/moyasar';
import { checkRateLimit, getClientIp, logInvalidTokenProbe } from '@/server/security/rate-limit';

const VerifyInvoiceSchema = z
  .object({
    paymentId: z.string().trim().min(1).max(120).optional(),
    id: z.string().trim().min(1).max(120).optional(),
  })
  .optional();

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const ip = getClientIp(req);
  const userAgent = req.headers.get('user-agent');
  const token = params.token;

  const rl = checkRateLimit(`pr_verify:${ip}`, 30, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'تجاوزت عدد المحاولات المسموح بها. يرجى الانتظار دقيقة قبل المحاولة مرة أخرى.' },
      { status: 429, headers: { 'Retry-After': String(rl.resetInSeconds) } }
    );
  }

  const pr = await getPaymentRequestByToken(token);
  if (!pr) {
    await logInvalidTokenProbe(ip, token, userAgent);
    return NextResponse.json(
      { error: 'طلب السداد غير موجود أو غير صالح' },
      { status: 404 }
    );
  }

  if (!isPaymentsEnabled()) {
    return NextResponse.json(
      { error: 'خدمة الدفع الإلكتروني غير مفعلة حالياً.' },
      { status: 503 }
    );
  }

  let paymentId: string | null = null;
  try {
    const rawBody = await req.json().catch(() => ({}));
    const parsed = VerifyInvoiceSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'بيانات التحقق غير صالحة' }, { status: 400 });
    }
    paymentId = parsed.data?.paymentId || parsed.data?.id || null;
  } catch {
    // Fallback to query string below
  }

  if (!paymentId) {
    const url = new URL(req.url);
    const paramId = url.searchParams.get('id')?.trim();
    paymentId = paramId && paramId.length <= 120 ? paramId : null;
  }

  try {
    const result = await confirmInvoicePayment({
      pr,
      paymentIdHint: paymentId,
    });

    if (result.outcome === 'paid') {
      return NextResponse.json({
        success: true,
        outcome: 'paid',
        alreadyProcessed: Boolean(result.alreadyProcessed),
        message: result.message,
        data: result.data,
      });
    }

    if (result.outcome === 'pending') {
      return NextResponse.json(
        {
          success: false,
          outcome: 'pending',
          message: result.message,
          data: result.data,
        },
        { status: 202 }
      );
    }

    if (result.outcome === 'failed') {
      return NextResponse.json(
        {
          success: false,
          outcome: 'failed',
          error: result.message,
          data: result.data,
        },
        { status: 422 }
      );
    }

    return NextResponse.json(
      { error: 'معرف عملية الدفع (payment_id) مفقود' },
      { status: 400 }
    );
  } catch (err: any) {
    if (err instanceof PaymentVerificationError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('[PAYMENT_VERIFY_UNEXPECTED_ERROR]', { requestId: pr.id });
    return NextResponse.json(
      { error: 'تعذر التحقق من عملية السداد، يرجى التواصل مع إدارة المكتب' },
      { status: 500 }
    );
  }
}
