import { NextRequest, NextResponse } from 'next/server';
import { getConsultationById, getSiteSettingsOrNull } from '@/server/db/dal';
import { buildMinimalConsultationStatus } from '@/server/payments/confirmation';
import {
  authorizeConsultationAccess,
  isConsultationTokenBoundToRecord,
} from '@/server/payments/recovery';
import { checkRateLimit, getClientIp } from '@/server/security/rate-limit';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const ip = getClientIp(req);
  const rl = checkRateLimit(`consult_status:${ip}`, 30, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a minute.' },
      { status: 429, headers: { 'Retry-After': String(rl.resetInSeconds) } }
    );
  }

  const consultationId = params.id;
  const auth = await authorizeConsultationAccess(req, consultationId);
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const [consultation, settings] = await Promise.all([
    getConsultationById(consultationId),
    getSiteSettingsOrNull(),
  ]);

  if (!consultation || !isConsultationTokenBoundToRecord(auth, consultation)) {
    return NextResponse.json({ error: 'Consultation record not found.' }, { status: 404 });
  }

  return NextResponse.json({
    success: true,
    status: buildMinimalConsultationStatus(consultation, settings),
  });
}
