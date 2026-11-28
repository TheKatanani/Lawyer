import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { COLLECTIONS, SITE_SETTINGS_DOC_ID, getDb } from '@/server/db/firestore';
import { seedFirestore } from '@/server/db/seed';
import { inspectAndRepairTeamArticles } from '@/server/db/repair-team-articles';
import { getSiteSettings, listServiceDocs } from '@/server/db/dal';
import { getPublishedProjection } from '@/server/repositories/content';

async function resetTeamAndArticles() {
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

describe('Admin teamMembers & articles repair utility', () => {
  beforeEach(async () => {
    await resetTeamAndArticles();
    await seedFirestore();
  });

  afterAll(async () => {
    await resetTeamAndArticles();
    await seedFirestore();
  });

  it('supports dry-run inspection without writes, repairs malformed teamMembers/articles only, and leaves other collections untouched', async () => {
    const db = getDb();

    // Mark custom siteSettings value to verify repair NEVER touches siteSettings or services
    await db
      .collection(COLLECTIONS.siteSettings)
      .doc(SITE_SETTINGS_DOC_ID)
      .update({ phone: '+966550001111' });

    const servicesBefore = (await listServiceDocs()).length;

    // Corrupt riyadh-alzahrani (teamMembers) & new-saudi-companies-law (articles)
    await db.collection(COLLECTIONS.teamMembers).doc('riyadh-alzahrani').set({
      id: 'riyadh-alzahrani',
      isPublished: true,
      locales: { ar: { slug: '' } },
      revisions: {},
    });

    await db.collection(COLLECTIONS.articles).doc('new-saudi-companies-law').set({
      id: 'new-saudi-companies-law',
      isPublished: true,
      locales: { ar: {}, en: {} },
      revisions: {},
    });

    // 1. Dry run reports planned repairs and writes nothing
    const dryReport = await inspectAndRepairTeamArticles(db, { dryRun: true });
    expect(dryReport.dryRun).toBe(true);
    const teamDry = dryReport.collections.find((c) => c.collection === COLLECTIONS.teamMembers)!;
    const artDry = dryReport.collections.find((c) => c.collection === COLLECTIONS.articles)!;
    expect(teamDry.writeCount).toBe(1);
    expect(teamDry.items[0].action).toBe('repair_from_seed');
    expect(artDry.writeCount).toBe(1);
    expect(artDry.items[0].action).toBe('repair_from_seed');

    // Confirm dry-run did not write
    const stillCorrupted = await getPublishedProjection('teamMember', 'riyadh-alzahrani', 'ar');
    expect(stillCorrupted).toBeNull();

    // 2. Apply repair only to teamMembers and articles
    const applyReport = await inspectAndRepairTeamArticles(db, { dryRun: false });
    expect(applyReport.dryRun).toBe(false);
    expect(applyReport.collections.every((c) => c.writeCount === 1)).toBe(true);

    // Confirm Arabic projections render properly again
    const riyadhAr = await getPublishedProjection('teamMember', 'riyadh-alzahrani', 'ar');
    expect(riyadhAr).not.toBeNull();
    expect(riyadhAr!.metadata.fullName).toContain('رياض');

    const articleAr = await getPublishedProjection('article', 'new-saudi-companies-law', 'ar');
    expect(articleAr).not.toBeNull();
    expect(articleAr!.title).toContain('نظام الشركات');

    // Confirm second dry run shows 0 pending writes
    const postCheck = await inspectAndRepairTeamArticles(db, { dryRun: true });
    expect(postCheck.collections.every((c) => c.writeCount === 0)).toBe(true);

    // Confirm unrelated collections remained untouched
    expect((await getSiteSettings()).phone).toBe('+966550001111');
    expect((await listServiceDocs()).length).toBe(servicesBefore);
  });
});
