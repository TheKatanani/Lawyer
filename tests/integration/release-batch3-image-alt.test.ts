import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { PUT as handlePutSettings } from '@/app/api/admin/settings/route';
import { POST as handleCreateInsight } from '@/app/api/admin/insights/route';
import { PATCH as handlePatchInsight } from '@/app/api/admin/insights/[id]/route';
import { POST as handleCreateTeam } from '@/app/api/admin/team/route';
import { PATCH as handlePatchTeam } from '@/app/api/admin/team/[id]/route';
import { encodeSessionPayload, SESSION_COOKIE_NAME } from '@/server/auth/session';
import { seedFirestore } from '@/server/db/seed';
import {
  getArticleDoc,
  getSiteSettings,
  getTeamMemberDoc,
  saveArticleDoc,
  saveTeamMemberDoc,
  updateSiteSettings,
} from '@/server/db/dal';
import { getPublishedProjection } from '@/server/repositories/content';

function makeSuperCookie() {
  const token = encodeSessionPayload('admin-rma-01', 'admin@rma-law.sa', 'super_admin');
  return `${SESSION_COOKIE_NAME}=${token}`;
}

const URL_1 = 'https://res.cloudinary.com/dhgk61npp/image/upload/v1797024459/rma-legal/photo-1.webp';
const URL_2 = 'https://res.cloudinary.com/dhgk61npp/image/upload/v1797024460/rma-legal/photo-2.webp';

describe('Release Blocker Batch 3: Bilingual Image Alt Persistence, Replacement Reset & Legacy Compatibility', () => {
  const superCookie = makeSuperCookie();

  beforeEach(async () => {
    await seedFirestore();
  });

  it('stores contextual bilingual siteImageAlts and decorative choice, binds src, rejects half-written descriptions, and clears stale alt on replacement', async () => {
    // Store initial custom override with bilingual AR/EN alt text bound to src
    const res1 = await handlePutSettings(
      new NextRequest('http://localhost:3000/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: superCookie },
        body: JSON.stringify({
          siteImages: { 'about-library': URL_1 },
          siteImageAlts: {
            'about-library': {
              src: URL_1,
              ar: 'مكتبة المكتب الجديدة بجدة',
              en: 'Updated Jeddah law library',
              decorative: false,
            },
          },
        }),
      })
    );
    expect(res1.status).toBe(200);
    const s1 = await getSiteSettings();
    expect(s1.siteImageAlts?.['about-library']).toEqual({
      src: URL_1,
      ar: 'مكتبة المكتب الجديدة بجدة',
      en: 'Updated Jeddah law library',
      decorative: false,
    });

    // Rejects half-written non-decorative alt & unknown image slot keys (400)
    const halfRes = await handlePutSettings(
      new NextRequest('http://localhost:3000/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: superCookie },
        body: JSON.stringify({
          siteImageAlts: {
            'about-library': { src: URL_1, decorative: false, ar: 'وصف عربي فقط', en: '  ' },
          },
        }),
      })
    );
    expect(halfRes.status).toBe(400);

    const unknownKeyRes = await handlePutSettings(
      new NextRequest('http://localhost:3000/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: superCookie },
        body: JSON.stringify({
          siteImageAlts: { 'non-existent-slot': { decorative: true } },
        }),
      })
    );
    expect(unknownKeyRes.status).toBe(400);

    // Replace photo URL without providing new alt metadata -> stale alt MUST be cleared
    const res2 = await handlePutSettings(
      new NextRequest('http://localhost:3000/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: superCookie },
        body: JSON.stringify({
          siteImages: { 'about-library': URL_2 },
        }),
      })
    );
    expect(res2.status).toBe(200);
    const s2 = await getSiteSettings();
    expect(s2.siteImages?.['about-library']).toBe(URL_2);
    expect(s2.siteImageAlts?.['about-library']).toBeUndefined();

    // Preserves legacy URL-only settings cleanly
    await updateSiteSettings({ siteImages: { 'legal-advisory-governance': URL_1 } });
    const sLegacy = await getSiteSettings();
    expect(sLegacy.siteImages?.['legal-advisory-governance']).toBe(URL_1);
  });

  it('stores, projects, and clears stale alt on article covers while supporting URL-only legacy articles', async () => {
    const createRes = await handleCreateInsight(
      new NextRequest('http://localhost:3000/api/admin/insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: superCookie },
        body: JSON.stringify({
          titleAr: 'مقال حوكمة',
          titleEn: 'Governance Briefing',
          summaryAr: 'ملخص عربي',
          summaryEn: 'English summary',
          coverAssetId: URL_1,
          coverAltAr: 'جلسة مجلس الإدارة',
          coverAltEn: 'Corporate board session',
          coverDecorative: false,
          customSlug: 'fixture-alt-article',
          publishImmediately: true,
        }),
      })
    );
    expect(createRes.status).toBe(201);

    const arProj = await getPublishedProjection('article', 'fixture-alt-article', 'ar');
    const enProj = await getPublishedProjection('article', 'fixture-alt-article', 'en');
    expect(arProj?.metadata.coverAlt).toBe('جلسة مجلس الإدارة');
    expect(enProj?.metadata.coverAlt).toBe('Corporate board session');
    expect(arProj?.metadata.coverDecorative).toBe(false);

    // Replace image URL via update-image without alt -> stale coverAlt cleared
    const imgPatch = await handlePatchInsight(
      new NextRequest('http://localhost:3000/api/admin/insights/fixture-alt-article', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: superCookie },
        body: JSON.stringify({ action: 'update-image', coverAssetId: URL_2 }),
      }),
      { params: Promise.resolve({ id: 'fixture-alt-article' }) }
    );
    expect(imgPatch.status).toBe(200);

    const arProjReplaced = await getPublishedProjection('article', 'fixture-alt-article', 'ar');
    expect(arProjReplaced?.metadata.coverAssetId).toBe(URL_2);
    expect(arProjReplaced?.metadata.coverAlt).toBeUndefined();

    // Deliberate decorative update
    const decoPatch = await handlePatchInsight(
      new NextRequest('http://localhost:3000/api/admin/insights/fixture-alt-article', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: superCookie },
        body: JSON.stringify({
          action: 'update-image',
          coverAssetId: URL_2,
          coverAltAr: '',
          coverAltEn: '',
          coverDecorative: true,
        }),
      }),
      { params: Promise.resolve({ id: 'fixture-alt-article' }) }
    );
    expect(decoPatch.status).toBe(200);
    const enProjDeco = await getPublishedProjection('article', 'fixture-alt-article', 'en');
    expect(enProjDeco?.metadata.coverDecorative).toBe(true);

    // URL-only legacy article compatibility
    const doc = await getArticleDoc('fixture-alt-article');
    if (doc) {
      delete doc.revisions[doc.locales.ar.publishedRevisionId!].coverAlt;
      delete doc.revisions[doc.locales.ar.publishedRevisionId!].coverDecorative;
      await saveArticleDoc(doc);
    }
    const legacyProj = await getPublishedProjection('article', 'fixture-alt-article', 'ar');
    expect(legacyProj?.metadata.coverAssetId).toBe(URL_2);
    expect(legacyProj?.metadata.coverAlt).toBeUndefined();
    expect(legacyProj?.metadata.coverDecorative).toBe(false);
  });

  it('stores, projects, and clears stale alt on team portraits while supporting URL-only legacy profiles', async () => {
    const createRes = await handleCreateTeam(
      new NextRequest('http://localhost:3000/api/admin/team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: superCookie },
        body: JSON.stringify({
          fullNameAr: 'أ. طارق السبيعي',
          fullNameEn: 'Tariq Al-Subaie',
          positionTitleAr: 'مستشار',
          positionTitleEn: 'Legal Advisor',
          portraitAssetId: URL_1,
          portraitAltAr: 'صورة طارق السبيعي في المكتب',
          portraitAltEn: 'Portrait of Tariq Al-Subaie in the office',
          portraitDecorative: false,
          customSlug: 'fixture-alt-lawyer',
          publishImmediately: true,
        }),
      })
    );
    expect(createRes.status).toBe(201);

    const arProj = await getPublishedProjection('teamMember', 'fixture-alt-lawyer', 'ar');
    const enProj = await getPublishedProjection('teamMember', 'fixture-alt-lawyer', 'en');
    expect(arProj?.metadata.portraitAlt).toBe('صورة طارق السبيعي في المكتب');
    expect(enProj?.metadata.portraitAlt).toBe('Portrait of Tariq Al-Subaie in the office');

    // Replace URL without providing new alt -> stale portraitAlt cleared
    const patchRes = await handlePatchTeam(
      new NextRequest('http://localhost:3000/api/admin/team/fixture-alt-lawyer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: superCookie },
        body: JSON.stringify({ portraitAssetId: URL_2 }),
      }),
      { params: Promise.resolve({ id: 'fixture-alt-lawyer' }) }
    );
    expect(patchRes.status).toBe(200);

    const enAfter = await getPublishedProjection('teamMember', 'fixture-alt-lawyer', 'en');
    expect(enAfter?.metadata.portraitAssetId).toBe(URL_2);
    expect(enAfter?.metadata.portraitAlt).toBeUndefined();

    // URL-only legacy member record projects cleanly
    const memberDoc = await getTeamMemberDoc('fixture-alt-lawyer');
    if (memberDoc) {
      delete memberDoc.revisions[memberDoc.locales.en.publishedRevisionId!].portraitAlt;
      delete memberDoc.revisions[memberDoc.locales.en.publishedRevisionId!].portraitDecorative;
      await saveTeamMemberDoc(memberDoc);
    }
    const legacyMember = await getPublishedProjection('teamMember', 'fixture-alt-lawyer', 'en');
    expect(legacyMember?.metadata.portraitAssetId).toBe(URL_2);
    expect(legacyMember?.metadata.portraitDecorative).toBe(false);
  });
});
