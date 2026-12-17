import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  GET as handleGetAdminServices,
  POST as handleCreateService,
} from '@/app/api/admin/services/route';
import { POST as handlePublishPaired } from '@/app/api/admin/publish/route';
import { POST as handleCreateTeam } from '@/app/api/admin/team/route';
import sitemap from '@/app/sitemap';
import { encodeSessionPayload, SESSION_COOKIE_NAME } from '@/server/auth/session';
import { seedFirestore } from '@/server/db/seed';
import { getServiceDoc, getTeamMemberDoc, saveAdmin } from '@/server/db/dal';
import {
  getPublishedProjection,
  listPublishedProjections,
} from '@/server/repositories/content';

function makeAuthCookie(
  role: 'super_admin' | 'admin' | 'editor',
  uid: string,
  email: string
) {
  const token = encodeSessionPayload(uid, email, role);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

describe('Release Blocker Batch 2: Draft-first Services & Neutral Team Defaults', () => {
  const editorCookie = makeAuthCookie('editor', 'admin-rma-03', 'editor@rma-law.sa');
  const adminCookie = makeAuthCookie('admin', 'release-batch2-admin', 'partner.qa@example.test');

  beforeEach(async () => {
    await seedFirestore();
    await saveAdmin({
      uid: 'release-batch2-admin', email: 'partner.qa@example.test', role: 'admin',
      displayName: 'Isolated release QA', isActive: true, mfaEnrolled: false,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
  });

  it('ui forms use draft-first save action and neutral empty team claim defaults', () => {
    const servicesSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/admin/ServicesAdminManager.tsx'),
      'utf8'
    );
    expect(servicesSrc).not.toContain('publishImmediately: true');
    expect(servicesSrc).toContain('حفظ كمسودة');

    const teamSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/admin/TeamAdminManager.tsx'),
      'utf8'
    );
    // Examples remain placeholders, not prefilled form values
    expect(teamSrc).toContain("credentialsAr: ''");
    expect(teamSrc).toContain("credentialsEn: ''");
    expect(teamSrc).toContain("positionTitleAr: ''");
    expect(teamSrc).toContain("positionTitleEn: ''");
    expect(teamSrc).toContain("practiceAreasAr: ''");
    expect(teamSrc).toContain("practiceAreasEn: ''");
    expect(teamSrc).not.toContain(
      "credentialsAr: 'ترخيص وزارة العدل, عضو الهيئة السعودية للمحامين'"
    );
    expect(teamSrc).not.toContain(
      "credentialsEn: 'Licensed Advocate - Saudi MOJ, Saudi Bar Association Member'"
    );
    expect(teamSrc).toContain('placeholder="ترخيص وزارة العدل رقم');
    expect(teamSrc).toContain('placeholder="MOJ License #1234');
  });

  it('creates services as drafts visible only in admin, absent publicly and from sitemap until authorized bilingual publish', async () => {
    const slug = 'draft-only-compliance-service';
    const existingCommercialBefore = await getServiceDoc('commercial-corporate');
    expect(existingCommercialBefore?.isPublished).toBe(true);

    // Editor creates draft without publishImmediately
    const createReq = new NextRequest('http://localhost:3000/api/admin/services', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: editorCookie },
      body: JSON.stringify({
        titleAr: 'خدمة الامتثال المؤقتة',
        titleEn: 'Draft Compliance Service',
        summaryAr: 'ملخص مسودة الامتثال.',
        summaryEn: 'Draft compliance summary.',
        customSlug: slug,
      }),
    });
    const createRes = await handleCreateService(createReq);
    expect(createRes.status).toBe(201);
    const createdJson = await createRes.json();
    expect(createdJson.service.isPublished).toBe(false);
    expect(createdJson.service.locales.ar.workflow).toBe('draft');
    expect(createdJson.service.locales.en.workflow).toBe('draft');
    expect(createdJson.service.locales.ar.publishedRevisionId).toBeUndefined();
    expect(createdJson.service.locales.en.publishedRevisionId).toBeUndefined();

    // Visible in admin list
    const adminListRes = await handleGetAdminServices(
      new NextRequest('http://localhost:3000/api/admin/services', {
        headers: { Cookie: editorCookie },
      })
    );
    expect(adminListRes.status).toBe(200);
    const adminListJson = await adminListRes.json();
    expect(adminListJson.services.some((s: { id: string }) => s.id === slug)).toBe(true);

    // Absent from AR/EN public listings, direct routes, consultation options, and sitemap
    const [arList, enList, arDirect, enDirect, entries] = await Promise.all([
      listPublishedProjections('service', 'ar'),
      listPublishedProjections('service', 'en'),
      getPublishedProjection('service', slug, 'ar'),
      getPublishedProjection('service', slug, 'en'),
      sitemap(),
    ]);

    expect(arList.some((s) => s.slug === slug || s.entityId === slug)).toBe(false);
    expect(enList.some((s) => s.slug === slug || s.entityId === slug)).toBe(false);
    expect(arDirect).toBeNull();
    expect(enDirect).toBeNull();
    expect(entries.some((e) => e.url.includes(`/services/${slug}`))).toBe(false);
    expect(entries.some((e) => e.url.endsWith('/ar/services/commercial-corporate'))).toBe(true);

    // Editor cannot publish separately
    const unauthPubReq = new NextRequest('http://localhost:3000/api/admin/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: editorCookie },
      body: JSON.stringify({ entityType: 'service', entityId: slug }),
    });
    const unauthPubRes = await handlePublishPaired(unauthPubReq);
    expect(unauthPubRes.status).toBe(403);
    expect((await getServiceDoc(slug))?.isPublished).toBe(false);

    // Authorized publisher publishes paired AR + EN
    const authPubReq = new NextRequest('http://localhost:3000/api/admin/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ entityType: 'service', entityId: slug }),
    });
    const authPubRes = await handlePublishPaired(authPubReq);
    expect(authPubRes.status).toBe(200);

    const [arListAfter, enListAfter, arDirectAfter, enDirectAfter, sitemapAfter] =
      await Promise.all([
        listPublishedProjections('service', 'ar'),
        listPublishedProjections('service', 'en'),
        getPublishedProjection('service', slug, 'ar'),
        getPublishedProjection('service', slug, 'en'),
        sitemap(),
      ]);

    expect(arListAfter.some((s) => s.slug === slug)).toBe(true);
    expect(enListAfter.some((s) => s.slug === slug)).toBe(true);
    expect(arDirectAfter?.title).toBe('خدمة الامتثال المؤقتة');
    expect(enDirectAfter?.title).toBe('Draft Compliance Service');
    expect(sitemapAfter.some((e) => e.url.endsWith(`/ar/services/${slug}`))).toBe(true);
    expect(sitemapAfter.some((e) => e.url.endsWith(`/en/services/${slug}`))).toBe(true);

    // Existing seeded service unchanged
    const existingCommercialAfter = await getServiceDoc('commercial-corporate');
    expect(existingCommercialAfter?.version).toBe(existingCommercialBefore?.version);
    expect(existingCommercialAfter?.locales.ar.publishedRevisionId).toBe(
      existingCommercialBefore?.locales.ar.publishedRevisionId
    );
  });

  it('creates untouched new team member drafts with zero license, membership, or accreditation claims and preserves existing members', async () => {
    const existingMemberBefore = await getTeamMemberDoc('riyadh-alzahrani');
    expect(existingMemberBefore).not.toBeNull();

    const createTeamReq = new NextRequest('http://localhost:3000/api/admin/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: editorCookie },
      body: JSON.stringify({
        fullNameAr: 'أ. فيصل القحطاني',
        fullNameEn: 'Faisal Al-Qahtani',
        positionTitleAr: '',
        positionTitleEn: '',
        summaryAr: '',
        summaryEn: '',
        verifiedCredentialsAr: [],
        verifiedCredentialsEn: [],
        practiceAreasAr: [],
        practiceAreasEn: [],
        portraitAssetId: '',
        publishImmediately: false,
      }),
    });
    const createTeamRes = await handleCreateTeam(createTeamReq);
    expect(createTeamRes.status).toBe(201);
    const { memberId } = await createTeamRes.json();

    const createdDoc = await getTeamMemberDoc(memberId);
    expect(createdDoc).not.toBeNull();
    expect(createdDoc?.isPublished).toBe(false);

    const arRev = createdDoc?.revisions[createdDoc.locales.ar.draftRevisionId];
    const enRev = createdDoc?.revisions[createdDoc.locales.en.draftRevisionId];

    expect(arRev?.verifiedCredentials).toEqual([]);
    expect(enRev?.verifiedCredentials).toEqual([]);
    expect(arRev?.practiceAreas).toEqual([]);
    expect(enRev?.practiceAreas).toEqual([]);
    expect(arRev?.positionTitle).toBe('');
    expect(enRev?.positionTitle).toBe('');
    expect(arRev?.approvalEvidenceRefs).toEqual([]);
    expect(enRev?.approvalEvidenceRefs).toEqual([]);

    const serialized = JSON.stringify(createdDoc);
    expect(serialized).not.toContain('MOJ-LICENSE-VERIFIED');
    expect(serialized).not.toContain('وزارة العدل');
    expect(serialized).not.toContain('الهيئة السعودية للمحامين');
    expect(serialized).not.toContain('Saudi Bar Association');
    expect(serialized).not.toContain('Legal Counsel & Attorney');

    // Existing team member preserved untouched
    const existingMemberAfter = await getTeamMemberDoc('riyadh-alzahrani');
    expect(existingMemberAfter).toEqual(existingMemberBefore);
  });
});
