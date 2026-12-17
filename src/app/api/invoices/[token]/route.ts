import { NextRequest, NextResponse } from 'next/server';
import { getPaymentRequestByToken } from '@/server/db/dal';
import { buildMinimalInvoiceData } from '@/server/payments/confirmation';
import { checkRateLimit, getClientIp, logInvalidTokenProbe } from '@/server/security/rate-limit';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const ip = getClientIp(req);
  const userAgent = req.headers.get('user-agent');
  const token = params.token;

  const rl = checkRateLimit(`pr_lookup:${ip}`, 15, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'تجاوزت الحد المسموح من الطلبات. يرجى المحاولة بعد قليل.' },
      { status: 429, headers: { 'Retry-After': String(rl.resetInSeconds) } }
    );
  }

  const pr = await getPaymentRequestByToken(token);
  if (!pr) {
    await logInvalidTokenProbe(ip, token, userAgent);
    return NextResponse.json(
      { error: 'طلب السداد غير موجود أو انتهت صلاحيته' },
      { status: 404 }
    );
  }

  return NextResponse.json({
    success: true,
    data: buildMinimalInvoiceData(pr),
  });
}
