import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { PATCH as handlePatchConsultation } from '@/app/api/admin/consultations/[id]/route';
import { getConsultationById, saveAdmin, saveConsultation } from '@/server/db/dal';
import { seedFirestore } from '@/server/db/seed';
import { clearRuntimeCaches } from '@/server/security/runtime-cache';
import { encodeSessionPayload, SESSION_COOKIE_NAME } from '@/server/auth/session';
import { COLLECTIONS, getDb } from '@/server/db/firestore';

describe('Consultation Drawer Scoped Save API Integration', () => {
  const consultationId = 'drawer-test-001';

  beforeEach(async () => {
    clearRuntimeCaches();
    await seedFirestore();
    for (const role of ['admin', 'editor'] as const) {
      await saveAdmin({
        uid: `staff-${role}-01`, email: `${role}@rma-law.sa`, role,
        displayName: 'Isolated drawer QA', isActive: true, mfaEnrolled: false,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      });
    }
    const db = getDb();
    const snap = await db.collection(COLLECTIONS.consultations).get();
    if (!snap.empty) {
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }

    await saveConsultation({
      id: consultationId,
      reference: 'CR-2026-7701',
      fullName: 'نورة القحطاني',
      phone: '+966501112233',
      serviceId: 'general',
      serviceLabelSnapshot: { ar: 'استفسار عام', en: 'General Inquiry' },
      status: 'pending',
      locale: 'ar',
      assignedLawyerId: null,
      scheduledAt: null,
      appointmentTimezone: 'Asia/Riyadh',
      meetingType: 'unassigned',
      meetingLink: null,
      meetingAddress: null,
      notes: [],
      history: [],
      paymentStatus: 'unpaid',
      paymentMethod: 'office_cash',
      amountMinor: 50000,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    });
  });

  function makePatchRequest(
    body: Record<string, unknown>,
    role: 'admin' | 'editor' = 'admin',
    uid = `staff-${role}-01`
  ) {
    const token = encodeSessionPayload(uid, `${role}@rma-law.sa`, role);
    return new NextRequest(`http://localhost:3000/api/admin/consultations/${consultationId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        cookie: `${SESSION_COOKIE_NAME}=${token}`,
      },
      body: JSON.stringify(body),
    });
  }

  it('saves only scheduling fields and preserves pending status, notes, payment, and audit log', async () => {
    const res = await handlePatchConsultation(
      makePatchRequest({
        assignedLawyerId: 'riyadh-alzahrani',
        scheduledAt: '2026-12-20T11:30:00.000Z',
        meetingType: 'online',
        meetingLink: 'https://meet.google.com/drawer-test',
      }),
      { params: Promise.resolve({ id: consultationId }) }
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.consultation.status).toBe('pending');
    expect(body.consultation.assignedLawyerId).toBe('riyadh-alzahrani');
    expect(body.consultation.scheduledAt).toBe('2026-12-20T11:30:00.000Z');
    expect(body.consultation.appointmentTimezone).toBe('Asia/Riyadh');
    expect(body.consultation.meetingType).toBe('online');
    expect(body.consultation.meetingLink).toBe('https://meet.google.com/drawer-test');
    expect(body.consultation.notes).toEqual([]);
    expect(body.consultation.paymentStatus).toBe('unpaid');
    expect(body.consultation.paymentMethod).toBe('office_cash');

    const stored = await getConsultationById(consultationId);
    expect(stored?.status).toBe('pending');
    expect(stored?.assignedLawyerId).toBe('riyadh-alzahrani');

    const auditSnap = await getDb()
      .collection(COLLECTIONS.auditLogs)
      .where('targetId', '==', consultationId)
      .get();
    expect(auditSnap.empty).toBe(false);
    expect(auditSnap.docs[0].data().action).toBe('CONSULTATION_UPDATED');
  });

  it('saves only a note without modifying status, scheduling, or payment fields', async () => {
    const res = await handlePatchConsultation(
      makePatchRequest({
        noteText: 'تم التواصل المبدئي عبر الهاتف بانتظار تأكيد العميل.',
      }),
      { params: Promise.resolve({ id: consultationId }) }
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.consultation.status).toBe('pending');
    expect(body.consultation.assignedLawyerId).toBeNull();
    expect(body.consultation.scheduledAt).toBeNull();
    expect(body.consultation.paymentStatus).toBe('unpaid');
    expect(body.consultation.notes).toHaveLength(1);
    expect(body.consultation.notes[0].text).toBe('تم التواصل المبدئي عبر الهاتف بانتظار تأكيد العميل.');
  });

  it('rejects invalid appointment timestamps and missing confirm prerequisites, and preserves RBAC', async () => {
    const unauthReq = new NextRequest(`http://localhost:3000/api/admin/consultations/${consultationId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ noteText: 'No session' }),
    });
    expect((await handlePatchConsultation(unauthReq, { params: Promise.resolve({ id: consultationId }) })).status).toBe(401);

    expect(
      (await handlePatchConsultation(makePatchRequest({ noteText: 'Editor blocked' }, 'editor'), {
        params: Promise.resolve({ id: consultationId }),
      })).status
    ).toBe(403);

    const badDateRes = await handlePatchConsultation(
      makePatchRequest({ scheduledAt: 'not-a-valid-date' }),
      { params: Promise.resolve({ id: consultationId }) }
    );
    expect(badDateRes.status).toBe(400);

    const confirmMissingRes = await handlePatchConsultation(
      makePatchRequest({ status: 'confirmed' }),
      { params: Promise.resolve({ id: consultationId }) }
    );
    expect(confirmMissingRes.status).toBe(400);
  });
});
