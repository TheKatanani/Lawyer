import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { COLLECTIONS, getDb } from '@/server/db/firestore';
import {
  getPublishedProjection,
  listAllPublishedProjections,
  listPublishedProjections,
} from '@/server/repositories/content';
import { seedFirestore } from '@/server/db/seed';
import { GET as handleLlmsTxt } from '@/app/llms.txt/route';
import handleSitemap from '@/app/sitemap';

async function clearTeamAndArticles() {
  const db = getDb();
  for (const col of [COLLECTIONS.teamMembers, COLLECTIONS.articles]) {
    const snap = await db.collection(col).get();
    if (!snap.empty) {
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }
}

describe('Resilient Firestore reads for malformed teamMembers and articles', () => {
  beforeEach(async () => {
    await clearTeamAndArticles();
    await seedFirestore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await clearTeamAndArticles();
    await seedFirestore();
  });

  it('falls back to English fields, handles invalid timestamps/arrays, skips broken docs, logs bad IDs, and never throws', async () => {
    const db = getDb();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Overwrite riyadh-alzahrani Arabic revision with partial malformed fields + English fallback intact
    await db
      .collection(COLLECTIONS.teamMembers)
      .doc('riyadh-alzahrani')
      .set({
        id: 'riyadh-alzahrani',
        sortOrder: 1,
        isPublished: true,
        version: 2,
        updatedAt: 'NOT_A_VALID_DATE',
        createdAt: { seconds: 1731400000, nanoseconds: 0 },
        locales: {
          ar: {
            slug: '',
            workflow: 'approved',
            draftRevisionId: 'missing-ar-rev',
            publishedRevisionId: 'missing-ar-rev',
          },
          en: {
            slug: 'riyadh-alzahrani',
            workflow: 'approved',
            draftRevisionId: 'rev-en-valid',
            publishedRevisionId: 'rev-en-valid',
          },
        },
        revisions: {
          'rev-en-valid': {
            id: 'rev-en-valid',
            entityId: 'riyadh-alzahrani',
            schemaVersion: 1,
            locale: 'en',
            title: 'Counselor Riyadh Alzahrani',
            slug: 'riyadh-alzahrani',
            fullName: 'Counselor Riyadh Alzahrani',
            positionTitle: 'Founding Partner',
            summary: 'Licensed Saudi advocate and international arbitrator.',
            practiceAreas: ['Commercial Litigation'],
            spokenLanguages: ['Arabic', 'English'],
            verifiedCredentials: ['Saudi Bar Association'],
            blocks: [{ id: 'b1', type: 'paragraph', data: { text: 'English bio fallback.' } }],
            seo: { title: 'Riyadh Alzahrani', description: 'Profile' },
            approvalEvidenceRefs: [],
            createdBy: 'system',
            createdAt: '2026-11-12T10:00:00Z',
          },
        },
      });

    // 2. Add a totally corrupted team member doc that cannot recover either locale
    await db.collection(COLLECTIONS.teamMembers).doc('corrupted-member-bad').set({
      id: 'corrupted-member-bad',
      isPublished: true,
      locales: 'not-an-object',
      revisions: null,
    });

    // 3. Overwrite article with corrupted Arabic fields + non-array blocks/strings
    await db
      .collection(COLLECTIONS.articles)
      .doc('new-saudi-companies-law')
      .set({
        id: 'new-saudi-companies-law',
        isPublished: true,
        categoryIds: 'corrupted-category-string',
        publishedAt: 'bad-timestamp',
        updatedAt: 'bad-timestamp',
        createdAt: 'bad-timestamp',
        locales: {
          ar: {
            slug: 'new-saudi-companies-law',
            workflow: 'approved',
            draftRevisionId: 'rev-art-ar-broken',
            publishedRevisionId: 'rev-art-ar-broken',
          },
          en: {
            slug: 'new-saudi-companies-law',
            workflow: 'approved',
            draftRevisionId: 'rev-art-en-ok',
            publishedRevisionId: 'rev-art-en-ok',
          },
        },
        revisions: {
          'rev-art-ar-broken': {
            id: 'rev-art-ar-broken',
            locale: 'ar',
            title: null, // missing Arabic title
            summary: 12345, // malformed non-string summary
            blocks: 'corrupted-blocks-string', // malformed blocks
            seo: null,
          },
          'rev-art-en-ok': {
            id: 'rev-art-en-ok',
            entityId: 'new-saudi-companies-law',
            schemaVersion: 1,
            locale: 'en',
            title: 'Strategic Dimensions of the New Saudi Companies Law',
            slug: 'new-saudi-companies-law',
            summary: 'English article summary fallback.',
            blocks: [{ id: 'b1', type: 'paragraph', data: { text: 'Fallback English article body.' } }],
            seo: { title: 'Companies Law', description: 'English SEO fallback' },
            approvalEvidenceRefs: [],
            createdBy: 'system',
            createdAt: '2026-11-10T08:00:00Z',
          },
        },
      });

    // /ar/team and /ar/team/riyadh-alzahrani read paths succeed cleanly via English fallback
    const arTeam = await listPublishedProjections('teamMember', 'ar');
    expect(arTeam.length).toBe(1);
    expect(arTeam[0].title).toBe('Counselor Riyadh Alzahrani');
    expect(arTeam[0].metadata.fullName).toBe('Counselor Riyadh Alzahrani');

    const riyadhAr = await getPublishedProjection('teamMember', 'riyadh-alzahrani', 'ar');
    expect(riyadhAr).not.toBeNull();
    expect(riyadhAr!.metadata.fullName).toBe('Counselor Riyadh Alzahrani');
    expect(riyadhAr!.blocks[0].data.text).toBe('English bio fallback.');

    // /ar/insights read path recovers English title, summary, and blocks without throwing
    const arArticles = await listPublishedProjections('article', 'ar');
    expect(arArticles.length).toBe(1);
    expect(arArticles[0].title).toBe('Strategic Dimensions of the New Saudi Companies Law');
    expect(arArticles[0].summary).toBe('English article summary fallback.');
    expect(arArticles[0].blocks[0].data.text).toBe('Fallback English article body.');

    // /sitemap.xml and /llms.txt never throw even with corrupted docs + invalid timestamps
    const allProj = await listAllPublishedProjections();
    expect(allProj.some((p) => p.entityId === 'riyadh-alzahrani')).toBe(true);

    const sitemapEntries = await handleSitemap();
    expect(Array.isArray(sitemapEntries)).toBe(true);
    expect(sitemapEntries.every((e) => e.lastModified instanceof Date && !Number.isNaN(e.lastModified.getTime()))).toBe(true);

    const llmsRes = await handleLlmsTxt();
    expect(llmsRes.status).toBe(200);
    const llmsBody = await llmsRes.text();
    expect(llmsBody).toContain('Counselor Riyadh Alzahrani');
    expect(llmsBody).toContain('Strategic Dimensions of the New Saudi Companies Law');

    // Verify bad document IDs were logged
    const allLogs = [...warnSpy.mock.calls, ...errSpy.mock.calls].flat().map((c) => JSON.stringify(c)).join(' ');
    expect(allLogs).toContain('corrupted-member-bad');
    expect(allLogs).toContain('riyadh-alzahrani');
    expect(allLogs).toContain('new-saudi-companies-law');
  });
});
