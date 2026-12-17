import { NextRequest, NextResponse } from 'next/server';
import { getPaymentRequestByToken } from '@/server/db/dal';
import {
  acquireInvoiceCheckoutLock,
  buildMinimalInvoiceData,
  finalizeInvoiceCheckoutIntent,
  releaseInvoiceCheckoutLock,
} from '@/server/payments/confirmation';
import {
  createMoyasarPaymentIntent,
  isPaymentsEnabled,
  PaymentVerificationError,
} from '@/server/payments/moyasar';
import { checkRateLimit, getClientIp, logInvalidTokenProbe } from '@/server/security/rate-limit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const ip = getClientIp(req);
  const userAgent = req.headers.get('user-agent');
  const token = params.token;

  const rl = checkRateLimit(`pr_checkout:${ip}`, 15, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'تجاوزت الحد المسموح من المحاولات. يرجى الانتظار دقيقة.' },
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

  const lock = await acquireInvoiceCheckoutLock(pr);

  if (lock.status === 'already_paid') {
    return NextResponse.json(
      {
        error: 'تم سداد هذا الطلب مسبقاً ولا يمكن إنشاء عملية دفع جديدة.',
        alreadyPaid: true,
        data: buildMinimalInvoiceData(lock.pr),
      },
      { status: 409 }
    );
  }

  if (lock.status === 'cancelled') {
    return NextResponse.json(
      { error: 'تم إلغاء طلب السداد ولا يمكن إتمام الدفع.' },
      { status: 409 }
    );
  }

  if (lock.status === 'expired') {
    return NextResponse.json(
      { error: 'انتهت صلاحية رابط السداد.' },
      { status: 410 }
    );
  }

  if (lock.status === 'pending') {
    return NextResponse.json(
      {
        error: 'توجد عملية دفع قيد التحقق لهذا الطلب حالياً.',
        paymentPending: true,
        paymentId: lock.paymentId,
        data: buildMinimalInvoiceData(lock.pr),
      },
      { status: 409 }
    );
  }

  const rawBody = await req.json().catch(() => ({}));
  const locale = rawBody?.locale === 'en' ? 'en' : 'ar';
  const origin = new URL(req.url).origin;

  try {
    const intent = await createMoyasarPaymentIntent({
      amountMinor: lock.pr.amountMinor,
      currency: lock.pr.currency || 'SAR',
      description: `RMA Legal - ${lock.pr.id} - ${lock.pr.clientName}`,
      callbackUrl: `${origin}/${locale}/pay/${lock.pr.token}`,
      metadata: {
        requestId: lock.pr.id,
        token: lock.pr.token,
      },
    });

    await finalizeInvoiceCheckoutIntent(lock.pr.id, lock.nonce, intent.id);

    return NextResponse.json({
      success: true,
      paymentIntent: {
        id: intent.id,
        client_secret: intent.client_secret,
      },
    });
  } catch (err: any) {
    await releaseInvoiceCheckoutLock(lock.pr.id, lock.nonce, lock.prevState);
    if (err instanceof PaymentVerificationError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: 'تعذر تجهيز جلسة الدفع الإلكتروني.' },
      { status: 500 }
    );
  }
}
