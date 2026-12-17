import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as handleCreateService } from '@/app/api/admin/services/route';
import { DELETE as handleDeleteService } from '@/app/api/admin/services/[id]/route';
import { DELETE as handleDeleteConsultation } from '@/app/api/admin/consultations/[id]/route';
import { encodeSessionPayload, SESSION_COOKIE_NAME } from '@/server/auth/session';
import { seedFirestore } from '@/server/db/seed';
import {
  getConsultationById,
  getServiceDoc,
  listAuditLogs,
  listConsultations,
  listServiceDocs,
  saveConsultation,
} from '@/server/db/dal';
import { getPublishedProjection, publishServicePaired } from '@/server/repositories/content';
import { ConsultationRequest } from '@/server/types';

function makeAuthCookie(
  role: 'super_admin' | 'admin' | 'editor' | 'inquiry_manager',
  uid: string,
  email: string
) {
  const token = encodeSessionPayload(uid, email, role);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

describe('Release Blocker Batch 1: Services & Consultations Deletion', () => {
  const superCookie = makeAuthCookie('super_admin', 'admin-rma-01', 'admin@rma-law.sa');
  const inquiryCookie = makeAuthCookie('inquiry_manager', 'admin-rma-04', 'intake@rma-law.sa');
  const editorCookie = makeAuthCookie('editor', 'admin-rma-03', 'editor@rma-law.sa');

  beforeEach(async () => {
    await seedFirestore();
  });

  it('deletes a synthetic service, writes an audit entry, removes AR/EN public projections, and preserves existing services', async () => {
    const createReq = new NextRequest('http://localhost:3000/api/admin/services', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie },
      body: JSON.stringify({
        titleAr: 'خدمة اختبار الحذف المؤقتة',
        titleEn: 'Temporary Deletion Test Service',
        summaryAr: 'خدمة تجريبية لاختبار الحذف الآمن.',
        summaryEn: 'Synthetic fixture to verify safe permanent deletion.',
        customSlug: 'fixture-delete-service',
        publishImmediately: false,
      }),
    });
    const createRes = await handleCreateService(createReq);
    expect(createRes.status).toBe(201);

    await publishServicePaired('fixture-delete-service', 'admin-rma-01');
    expect(await getPublishedProjection('service', 'fixture-delete-service', 'ar')).not.toBeNull();
    expect(await getPublishedProjection('service', 'fixture-delete-service', 'en')).not.toBeNull();

    const baselineCommercial = await getServiceDoc('commercial-corporate');
    expect(baselineCommercial).not.toBeNull();

    // Denied role cannot delete service
    const deniedReq = new NextRequest('http://localhost:3000/api/admin/services/fixture-delete-service', {
      method: 'DELETE',
      headers: { Cookie: inquiryCookie },
    });
    const deniedRes = await handleDeleteService(deniedReq, {
      params: Promise.resolve({ id: 'fixture-delete-service' }),
    });
    expect(deniedRes.status).toBe(403);
    expect(await getServiceDoc('fixture-delete-service')).not.toBeNull();

    // Unauthenticated request denied
    const unauthReq = new NextRequest('http://localhost:3000/api/admin/services/fixture-delete-service', {
      method: 'DELETE',
    });
    const unauthRes = await handleDeleteService(unauthReq, {
      params: Promise.resolve({ id: 'fixture-delete-service' }),
    });
    expect(unauthRes.status).toBe(401);
    expect(await getServiceDoc('fixture-delete-service')).not.toBeNull();

    // Authorized delete removes fixture, removes AR & EN public projections, logs audit, preserves baseline
    const deleteReq = new NextRequest('http://localhost:3000/api/admin/services/fixture-delete-service', {
      method: 'DELETE',
      headers: { Cookie: superCookie },
    });
    const deleteRes = await handleDeleteService(deleteReq, {
      params: Promise.resolve({ id: 'fixture-delete-service' }),
    });
    expect(deleteRes.status).toBe(200);

    expect(await getServiceDoc('fixture-delete-service')).toBeNull();
    expect(await getPublishedProjection('service', 'fixture-delete-service', 'ar')).toBeNull();
    expect(await getPublishedProjection('service', 'fixture-delete-service', 'en')).toBeNull();

    const remainingServices = await listServiceDocs();
    expect(remainingServices.some((s) => s.id === 'commercial-corporate')).toBe(true);

    const logs = await listAuditLogs(50);
    const deleteLog = logs.find(
      (l) => l.action === 'SERVICE_DELETED' && l.targetId === 'fixture-delete-service'
    );
    expect(deleteLog).toBeDefined();
    expect(deleteLog?.actorUid).toBe('admin-rma-01');
  });

  it('enforces purge RBAC on consultation deletion, writes audit entry, and leaves existing records untouched', async () => {
    const nowIso = new Date().toISOString();
    const syntheticConsultation: ConsultationRequest = {
      id: 'fixture-consult-delete-01',
      reference: 'CR-FIX-9001',
      fullName: 'Synthetic Test Client',
      phone: '+966500009001',
      serviceId: 'commercial-corporate',
      serviceLabelSnapshot: {
        ar: 'القضايا التجارية والشركات',
        en: 'Commercial & Corporate Law',
      },
      appointmentTimezone: 'Asia/Riyadh',
      status: 'pending',
      locale: 'ar',
      notes: [],
      history: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await saveConsultation(syntheticConsultation);

    const beforeList = await listConsultations();
    const otherConsultation = beforeList.find((c) => c.id !== syntheticConsultation.id);
    expect(otherConsultation).toBeDefined();

    // Roles lacking inquiries.purge must fail with 403
    for (const [label, cookie] of [
      ['inquiry_manager', inquiryCookie],
      ['editor', editorCookie],
    ] as const) {
      const deniedReq = new NextRequest(
        `http://localhost:3000/api/admin/consultations/${syntheticConsultation.id}`,
        { method: 'DELETE', headers: { Cookie: cookie } }
      );
      const deniedRes = await handleDeleteConsultation(deniedReq, {
        params: Promise.resolve({ id: syntheticConsultation.id }),
      });
      expect(deniedRes.status, `${label} must be denied 403`).toBe(403);
      expect(await getConsultationById(syntheticConsultation.id)).not.toBeNull();
    }

    // Super admin deletes synthetic fixture
    const deleteReq = new NextRequest(
      `http://localhost:3000/api/admin/consultations/${syntheticConsultation.id}`,
      { method: 'DELETE', headers: { Cookie: superCookie } }
    );
    const deleteRes = await handleDeleteConsultation(deleteReq, {
      params: Promise.resolve({ id: syntheticConsultation.id }),
    });
    expect(deleteRes.status).toBe(200);

    expect(await getConsultationById(syntheticConsultation.id)).toBeNull();
    if (otherConsultation) {
      expect(await getConsultationById(otherConsultation.id)).not.toBeNull();
    }

    const logs = await listAuditLogs(50);
    const consultDeleteLog = logs.find(
      (l) =>
        l.action === 'CONSULTATION_DELETED' && l.targetId === syntheticConsultation.id
    );
    expect(consultDeleteLog).toBeDefined();
    expect(consultDeleteLog?.details?.reference).toBe('CR-FIX-9001');
  });
});
