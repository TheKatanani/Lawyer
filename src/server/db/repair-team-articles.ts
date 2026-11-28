import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, getDb, resolveProjectId } from './firestore';
import { buildSeedArticles, buildSeedTeamMembers } from './seed-defaults';
import { ArticleDocument, TeamMemberDocument } from '../types';

if (typeof window !== 'undefined') {
  throw new Error(
    'src/server/db/repair-team-articles.ts is server-only and cannot run in browser code.'
  );
}

export type RepairActionKind =
  | 'ok'
  | 'add_missing_seed'
  | 'repair_from_seed'
  | 'repair_from_en_fallback'
  | 'skipped_unrecoverable';

export interface RepairItemOutcome {
  id: string;
  action: RepairActionKind;
  reasons: string[];
}

export interface RepairCollectionSummary {
  collection: string;
  inspectedCount: number;
  writeCount: number;
  items: RepairItemOutcome[];
}

export interface RepairReport {
  dryRun: boolean;
  projectId: string;
  collections: RepairCollectionSummary[];
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidIso(value: unknown): boolean {
  return typeof value === 'string' && !Number.isNaN(new Date(value).getTime());
}

function isStringList(value: unknown): boolean {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function isBlocksArray(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((b) => isRecord(b) && isNonEmptyString(b.type) && isRecord(b.data))
  );
}

function resolveLocaleRev(
  doc: Record<string, any>,
  locale: 'ar' | 'en'
): Record<string, any> | null {
  const ptr = isRecord(doc.locales?.[locale]) ? doc.locales[locale] : null;
  const revs = isRecord(doc.revisions) ? doc.revisions : {};
  const revId =
    (ptr &&
      (isNonEmptyString(ptr.publishedRevisionId)
        ? ptr.publishedRevisionId
        : isNonEmptyString(ptr.approvedRevisionId)
        ? ptr.approvedRevisionId
        : isNonEmptyString(ptr.draftRevisionId)
        ? ptr.draftRevisionId
        : '')) ||
    '';
  if (revId && isRecord(revs[revId])) return revs[revId];
  return null;
}

function findTeamIssues(docId: string, raw: unknown): string[] {
  if (!isRecord(raw)) return ['document_not_an_object'];
  const reasons: string[] = [];
  if (!isNonEmptyString(raw.id) || raw.id !== docId) reasons.push('missing_or_mismatched_id');
  if (!isValidIso(raw.createdAt)) reasons.push('invalid_createdAt');
  if (!isValidIso(raw.updatedAt)) reasons.push('invalid_updatedAt');
  if (!isRecord(raw.locales)) reasons.push('missing_locales_map');
  if (!isRecord(raw.revisions)) reasons.push('missing_revisions_map');

  for (const loc of ['ar', 'en'] as const) {
    const ptr = raw.locales?.[loc];
    if (!isRecord(ptr) || !isNonEmptyString(ptr.slug)) {
      reasons.push(`missing_locales_${loc}_slug`);
    }
    const rev = resolveLocaleRev(raw, loc);
    if (!rev) {
      reasons.push(`missing_${loc}_revision`);
      continue;
    }
    if (!isNonEmptyString(rev.fullName)) reasons.push(`missing_${loc}_fullName`);
    if (!isNonEmptyString(rev.positionTitle)) reasons.push(`missing_${loc}_positionTitle`);
    if (!isNonEmptyString(rev.summary)) reasons.push(`missing_${loc}_summary`);
    if (!isNonEmptyString(rev.slug)) reasons.push(`missing_${loc}_rev_slug`);
    if (!isStringList(rev.practiceAreas) || rev.practiceAreas.length === 0) {
      reasons.push(`malformed_${loc}_practiceAreas`);
    }
    if (!isStringList(rev.spokenLanguages) || rev.spokenLanguages.length === 0) {
      reasons.push(`malformed_${loc}_spokenLanguages`);
    }
    if (!isStringList(rev.verifiedCredentials)) {
      reasons.push(`malformed_${loc}_verifiedCredentials`);
    }
    if (!isBlocksArray(rev.blocks)) {
      reasons.push(`malformed_${loc}_blocks`);
    }
  }
  return reasons;
}

function repairTeamDocWithSeed(raw: unknown, seed: TeamMemberDocument): TeamMemberDocument {
  const doc = isRecord(raw) ? raw : {};
  const nowIso = new Date().toISOString();
  const baseRevs = isRecord(doc.revisions) ? { ...doc.revisions } : {};
  const existingAr = resolveLocaleRev(doc, 'ar');
  const existingEn = resolveLocaleRev(doc, 'en');
  const seedArRevId = seed.locales.ar.publishedRevisionId || seed.locales.ar.draftRevisionId;
  const seedEnRevId = seed.locales.en.publishedRevisionId || seed.locales.en.draftRevisionId;
  const seedAr = seed.revisions[seedArRevId];
  const seedEn = seed.revisions[seedEnRevId];

  const repairedAr = {
    ...seedAr,
    ...(isRecord(existingAr) ? existingAr : {}),
    id: seedAr.id,
    entityId: seed.id,
    locale: 'ar' as const,
    slug: isNonEmptyString(existingAr?.slug) ? existingAr!.slug : seedAr.slug,
    title: isNonEmptyString(existingAr?.title) ? existingAr!.title : seedAr.title,
    fullName: isNonEmptyString(existingAr?.fullName) ? existingAr!.fullName : seedAr.fullName,
    positionTitle: isNonEmptyString(existingAr?.positionTitle)
      ? existingAr!.positionTitle
      : seedAr.positionTitle,
    summary: isNonEmptyString(existingAr?.summary) ? existingAr!.summary : seedAr.summary,
    practiceAreas:
      isStringList(existingAr?.practiceAreas) && existingAr!.practiceAreas.length > 0
        ? existingAr!.practiceAreas
        : seedAr.practiceAreas,
    spokenLanguages:
      isStringList(existingAr?.spokenLanguages) && existingAr!.spokenLanguages.length > 0
        ? existingAr!.spokenLanguages
        : seedAr.spokenLanguages,
    verifiedCredentials:
      isStringList(existingAr?.verifiedCredentials) && existingAr!.verifiedCredentials.length > 0
        ? existingAr!.verifiedCredentials
        : seedAr.verifiedCredentials,
    blocks: isBlocksArray(existingAr?.blocks) ? existingAr!.blocks : seedAr.blocks,
    seo: isRecord(existingAr?.seo) && isNonEmptyString(existingAr?.seo?.title) ? existingAr!.seo : seedAr.seo,
  };

  const repairedEn = {
    ...seedEn,
    ...(isRecord(existingEn) ? existingEn : {}),
    id: seedEn.id,
    entityId: seed.id,
    locale: 'en' as const,
    slug: isNonEmptyString(existingEn?.slug) ? existingEn!.slug : seedEn.slug,
    title: isNonEmptyString(existingEn?.title) ? existingEn!.title : seedEn.title,
    fullName: isNonEmptyString(existingEn?.fullName) ? existingEn!.fullName : seedEn.fullName,
    positionTitle: isNonEmptyString(existingEn?.positionTitle)
      ? existingEn!.positionTitle
      : seedEn.positionTitle,
    summary: isNonEmptyString(existingEn?.summary) ? existingEn!.summary : seedEn.summary,
    practiceAreas:
      isStringList(existingEn?.practiceAreas) && existingEn!.practiceAreas.length > 0
        ? existingEn!.practiceAreas
        : seedEn.practiceAreas,
    spokenLanguages:
      isStringList(existingEn?.spokenLanguages) && existingEn!.spokenLanguages.length > 0
        ? existingEn!.spokenLanguages
        : seedEn.spokenLanguages,
    verifiedCredentials:
      isStringList(existingEn?.verifiedCredentials) && existingEn!.verifiedCredentials.length > 0
        ? existingEn!.verifiedCredentials
        : seedEn.verifiedCredentials,
    blocks: isBlocksArray(existingEn?.blocks) ? existingEn!.blocks : seedEn.blocks,
    seo: isRecord(existingEn?.seo) && isNonEmptyString(existingEn?.seo?.title) ? existingEn!.seo : seedEn.seo,
  };

  return {
    ...seed,
    ...doc,
    id: seed.id,
    isPublished: typeof doc.isPublished === 'boolean' ? doc.isPublished : seed.isPublished,
    version: (typeof doc.version === 'number' ? doc.version : 1) + 1,
    createdAt: isValidIso(doc.createdAt) ? doc.createdAt : seed.createdAt,
    updatedAt: nowIso,
    locales: {
      ar: seed.locales.ar,
      en: seed.locales.en,
    },
    revisions: {
      ...baseRevs,
      [seedAr.id]: repairedAr,
      [seedEn.id]: repairedEn,
    },
  };
}

function repairCustomTeamDoc(docId: string, raw: unknown): TeamMemberDocument | null {
  if (!isRecord(raw)) return null;
  const existingEn = resolveLocaleRev(raw, 'en');
  const existingAr = resolveLocaleRev(raw, 'ar');
  const fallback = existingEn || existingAr;
  if (!fallback || !isNonEmptyString(fallback.fullName || fallback.title)) {
    return null;
  }

  const nowIso = new Date().toISOString();
  const baseRevs = isRecord(raw.revisions) ? { ...raw.revisions } : {};
  const arRevId = existingAr?.id || `rev-tm-${docId}-ar-repaired`;
  const enRevId = existingEn?.id || `rev-tm-${docId}-en-repaired`;

  const cleanRev = (loc: 'ar' | 'en', rev: Record<string, any> | null, revId: string) => ({
    ...fallback,
    ...(isRecord(rev) ? rev : {}),
    id: revId,
    entityId: docId,
    locale: loc,
    slug: isNonEmptyString(rev?.slug) ? rev!.slug : isNonEmptyString(fallback.slug) ? fallback.slug : docId,
    title: isNonEmptyString(rev?.title)
      ? rev!.title
      : isNonEmptyString(rev?.fullName)
      ? rev!.fullName
      : fallback.fullName || fallback.title,
    fullName: isNonEmptyString(rev?.fullName)
      ? rev!.fullName
      : fallback.fullName || fallback.title,
    positionTitle: isNonEmptyString(rev?.positionTitle)
      ? rev!.positionTitle
      : fallback.positionTitle || 'Legal Counsel',
    summary: isNonEmptyString(rev?.summary) ? rev!.summary : fallback.summary || fallback.fullName,
    practiceAreas: isStringList(rev?.practiceAreas)
      ? rev!.practiceAreas
      : isStringList(fallback.practiceAreas)
      ? fallback.practiceAreas
      : [],
    spokenLanguages:
      isStringList(rev?.spokenLanguages) && rev!.spokenLanguages.length > 0
        ? rev!.spokenLanguages
        : isStringList(fallback.spokenLanguages) && fallback.spokenLanguages.length > 0
        ? fallback.spokenLanguages
        : ['العربية', 'English'],
    verifiedCredentials: isStringList(rev?.verifiedCredentials)
      ? rev!.verifiedCredentials
      : isStringList(fallback.verifiedCredentials)
      ? fallback.verifiedCredentials
      : [],
    blocks: isBlocksArray(rev?.blocks)
      ? rev!.blocks
      : isBlocksArray(fallback.blocks)
      ? fallback.blocks
      : [{ id: 'b1', type: 'paragraph' as const, data: { text: fallback.summary || fallback.fullName } }],
    seo:
      isRecord(rev?.seo) && isNonEmptyString(rev?.seo?.title)
        ? rev!.seo
        : {
            title: fallback.fullName || fallback.title,
            description: fallback.summary || fallback.fullName || '',
          },
    approvalEvidenceRefs: Array.isArray(rev?.approvalEvidenceRefs) ? rev!.approvalEvidenceRefs : [],
    createdBy: isNonEmptyString(rev?.createdBy) ? rev!.createdBy : 'repair-script',
    createdAt: isValidIso(rev?.createdAt) ? rev!.createdAt : nowIso,
  });

  const cleanAr = cleanRev('ar', existingAr, arRevId);
  const cleanEn = cleanRev('en', existingEn, enRevId);
  const isPub = Boolean(raw.isPublished);

  return {
    ...(raw as TeamMemberDocument),
    id: docId,
    schemaVersion: 1,
    version: (typeof raw.version === 'number' ? raw.version : 1) + 1,
    sortOrder: typeof raw.sortOrder === 'number' ? raw.sortOrder : 10,
    isPublished: isPub,
    createdAt: isValidIso(raw.createdAt) ? raw.createdAt : nowIso,
    updatedAt: nowIso,
    locales: {
      ar: {
        workflow: isPub ? 'approved' : 'draft',
        draftRevisionId: arRevId,
        approvedRevisionId: isPub ? arRevId : undefined,
        publishedRevisionId: isPub ? arRevId : undefined,
        slug: cleanAr.slug,
      },
      en: {
        workflow: isPub ? 'approved' : 'draft',
        draftRevisionId: enRevId,
        approvedRevisionId: isPub ? enRevId : undefined,
        publishedRevisionId: isPub ? enRevId : undefined,
        slug: cleanEn.slug,
      },
    },
    revisions: {
      ...baseRevs,
      [arRevId]: cleanAr,
      [enRevId]: cleanEn,
    },
  };
}

function findArticleIssues(docId: string, raw: unknown): string[] {
  if (!isRecord(raw)) return ['document_not_an_object'];
  const reasons: string[] = [];
  if (!isNonEmptyString(raw.id) || raw.id !== docId) reasons.push('missing_or_mismatched_id');
  if (!isValidIso(raw.createdAt)) reasons.push('invalid_createdAt');
  if (!isValidIso(raw.updatedAt)) reasons.push('invalid_updatedAt');
  if (raw.publishedAt !== undefined && raw.publishedAt !== null && !isValidIso(raw.publishedAt)) {
    reasons.push('invalid_publishedAt');
  }
  if (!isRecord(raw.locales)) reasons.push('missing_locales_map');
  if (!isRecord(raw.revisions)) reasons.push('missing_revisions_map');

  for (const loc of ['ar', 'en'] as const) {
    const ptr = raw.locales?.[loc];
    if (!isRecord(ptr) || !isNonEmptyString(ptr.slug)) {
      reasons.push(`missing_locales_${loc}_slug`);
    }
    const rev = resolveLocaleRev(raw, loc);
    if (!rev) {
      reasons.push(`missing_${loc}_revision`);
      continue;
    }
    if (!isNonEmptyString(rev.title)) reasons.push(`missing_${loc}_title`);
    if (!isNonEmptyString(rev.summary)) reasons.push(`missing_${loc}_summary`);
    if (!isNonEmptyString(rev.slug)) reasons.push(`missing_${loc}_rev_slug`);
    if (!isBlocksArray(rev.blocks)) reasons.push(`malformed_${loc}_blocks`);
  }
  return reasons;
}

function repairArticleDocWithSeed(raw: unknown, seed: ArticleDocument): ArticleDocument {
  const doc = isRecord(raw) ? raw : {};
  const nowIso = new Date().toISOString();
  const baseRevs = isRecord(doc.revisions) ? { ...doc.revisions } : {};
  const existingAr = resolveLocaleRev(doc, 'ar');
  const existingEn = resolveLocaleRev(doc, 'en');
  const seedArRevId = seed.locales.ar.publishedRevisionId || seed.locales.ar.draftRevisionId;
  const seedEnRevId = seed.locales.en.publishedRevisionId || seed.locales.en.draftRevisionId;
  const seedAr = seed.revisions[seedArRevId];
  const seedEn = seed.revisions[seedEnRevId];

  const repairedAr = {
    ...seedAr,
    ...(isRecord(existingAr) ? existingAr : {}),
    id: seedAr.id,
    entityId: seed.id,
    locale: 'ar' as const,
    slug: isNonEmptyString(existingAr?.slug) ? existingAr!.slug : seedAr.slug,
    title: isNonEmptyString(existingAr?.title) ? existingAr!.title : seedAr.title,
    summary: isNonEmptyString(existingAr?.summary) ? existingAr!.summary : seedAr.summary,
    blocks: isBlocksArray(existingAr?.blocks) ? existingAr!.blocks : seedAr.blocks,
    seo: isRecord(existingAr?.seo) && isNonEmptyString(existingAr?.seo?.title) ? existingAr!.seo : seedAr.seo,
  };

  const repairedEn = {
    ...seedEn,
    ...(isRecord(existingEn) ? existingEn : {}),
    id: seedEn.id,
    entityId: seed.id,
    locale: 'en' as const,
    slug: isNonEmptyString(existingEn?.slug) ? existingEn!.slug : seedEn.slug,
    title: isNonEmptyString(existingEn?.title) ? existingEn!.title : seedEn.title,
    summary: isNonEmptyString(existingEn?.summary) ? existingEn!.summary : seedEn.summary,
    blocks: isBlocksArray(existingEn?.blocks) ? existingEn!.blocks : seedEn.blocks,
    seo: isRecord(existingEn?.seo) && isNonEmptyString(existingEn?.seo?.title) ? existingEn!.seo : seedEn.seo,
  };

  return {
    ...seed,
    ...doc,
    id: seed.id,
    categoryIds: isStringList(doc.categoryIds) ? doc.categoryIds : seed.categoryIds,
    relatedServiceIds: isStringList(doc.relatedServiceIds)
      ? doc.relatedServiceIds
      : seed.relatedServiceIds,
    isPublished: typeof doc.isPublished === 'boolean' ? doc.isPublished : seed.isPublished,
    version: (typeof doc.version === 'number' ? doc.version : 1) + 1,
    createdAt: isValidIso(doc.createdAt) ? doc.createdAt : seed.createdAt,
    publishedAt: isValidIso(doc.publishedAt) ? doc.publishedAt : seed.publishedAt,
    updatedAt: nowIso,
    locales: {
      ar: seed.locales.ar,
      en: seed.locales.en,
    },
    revisions: {
      ...baseRevs,
      [seedAr.id]: repairedAr,
      [seedEn.id]: repairedEn,
    },
  };
}

function repairCustomArticleDoc(docId: string, raw: unknown): ArticleDocument | null {
  if (!isRecord(raw)) return null;
  const existingEn = resolveLocaleRev(raw, 'en');
  const existingAr = resolveLocaleRev(raw, 'ar');
  const fallback = existingEn || existingAr;
  if (!fallback || !isNonEmptyString(fallback.title)) {
    return null;
  }

  const nowIso = new Date().toISOString();
  const baseRevs = isRecord(raw.revisions) ? { ...raw.revisions } : {};
  const arRevId = existingAr?.id || `rev-art-${docId}-ar-repaired`;
  const enRevId = existingEn?.id || `rev-art-${docId}-en-repaired`;

  const cleanRev = (loc: 'ar' | 'en', rev: Record<string, any> | null, revId: string) => ({
    ...fallback,
    ...(isRecord(rev) ? rev : {}),
    id: revId,
    entityId: docId,
    locale: loc,
    slug: isNonEmptyString(rev?.slug) ? rev!.slug : isNonEmptyString(fallback.slug) ? fallback.slug : docId,
    title: isNonEmptyString(rev?.title) ? rev!.title : fallback.title,
    summary: isNonEmptyString(rev?.summary) ? rev!.summary : fallback.summary || fallback.title,
    blocks: isBlocksArray(rev?.blocks)
      ? rev!.blocks
      : isBlocksArray(fallback.blocks)
      ? fallback.blocks
      : [{ id: 'b1', type: 'paragraph' as const, data: { text: fallback.summary || fallback.title } }],
    seo:
      isRecord(rev?.seo) && isNonEmptyString(rev?.seo?.title)
        ? rev!.seo
        : {
            title: fallback.title,
            description: fallback.summary || fallback.title || '',
          },
    approvalEvidenceRefs: Array.isArray(rev?.approvalEvidenceRefs) ? rev!.approvalEvidenceRefs : [],
    createdBy: isNonEmptyString(rev?.createdBy) ? rev!.createdBy : 'repair-script',
    createdAt: isValidIso(rev?.createdAt) ? rev!.createdAt : nowIso,
  });

  const cleanAr = cleanRev('ar', existingAr, arRevId);
  const cleanEn = cleanRev('en', existingEn, enRevId);
  const isPub = Boolean(raw.isPublished);

  return {
    ...(raw as ArticleDocument),
    id: docId,
    schemaVersion: 1,
    version: (typeof raw.version === 'number' ? raw.version : 1) + 1,
    categoryIds: isStringList(raw.categoryIds) ? raw.categoryIds : ['corporate-law'],
    relatedServiceIds: isStringList(raw.relatedServiceIds) ? raw.relatedServiceIds : [],
    isPublished: isPub,
    createdAt: isValidIso(raw.createdAt) ? raw.createdAt : nowIso,
    publishedAt: isValidIso(raw.publishedAt) ? raw.publishedAt : isPub ? nowIso : undefined,
    updatedAt: nowIso,
    locales: {
      ar: {
        workflow: isPub ? 'approved' : 'draft',
        draftRevisionId: arRevId,
        approvedRevisionId: isPub ? arRevId : undefined,
        publishedRevisionId: isPub ? arRevId : undefined,
        slug: cleanAr.slug,
      },
      en: {
        workflow: isPub ? 'approved' : 'draft',
        draftRevisionId: enRevId,
        approvedRevisionId: isPub ? enRevId : undefined,
        publishedRevisionId: isPub ? enRevId : undefined,
        slug: cleanEn.slug,
      },
    },
    revisions: {
      ...baseRevs,
      [arRevId]: cleanAr,
      [enRevId]: cleanEn,
    },
  };
}

/**
 * Validates and repairs/re-seeds ONLY `teamMembers` and `articles`.
 * Respects `dryRun` strictly (zero Firestore writes when `dryRun: true`).
 */
export async function inspectAndRepairTeamArticles(
  dbInstance?: Firestore,
  options?: { dryRun?: boolean }
): Promise<RepairReport> {
  const dryRun = Boolean(options?.dryRun);
  const db = dbInstance || getDb();
  const projectId = resolveProjectId();

  const teamSeeds = buildSeedTeamMembers();
  const teamSeedMap = new Map(teamSeeds.map((m) => [m.id, m]));
  const articleSeeds = buildSeedArticles();
  const articleSeedMap = new Map(articleSeeds.map((a) => [a.id, a]));

  // 1. Inspect & repair teamMembers ONLY
  const teamCol = db.collection(COLLECTIONS.teamMembers);
  const teamSnap = await teamCol.get();
  const teamSummary: RepairCollectionSummary = {
    collection: COLLECTIONS.teamMembers,
    inspectedCount: teamSnap.size,
    writeCount: 0,
    items: [],
  };
  const teamWrites: Array<{ id: string; doc: TeamMemberDocument }> = [];
  const seenTeamIds = new Set<string>();

  for (const snap of teamSnap.docs) {
    seenTeamIds.add(snap.id);
    const data = snap.data();
    const reasons = findTeamIssues(snap.id, data);
    if (reasons.length === 0) {
      teamSummary.items.push({ id: snap.id, action: 'ok', reasons: [] });
      continue;
    }

    const matchingSeed = teamSeedMap.get(snap.id);
    if (matchingSeed) {
      teamWrites.push({ id: snap.id, doc: repairTeamDocWithSeed(data, matchingSeed) });
      teamSummary.items.push({ id: snap.id, action: 'repair_from_seed', reasons });
      continue;
    }

    const fallbackDoc = repairCustomTeamDoc(snap.id, data);
    if (fallbackDoc) {
      teamWrites.push({ id: snap.id, doc: fallbackDoc });
      teamSummary.items.push({ id: snap.id, action: 'repair_from_en_fallback', reasons });
    } else {
      teamSummary.items.push({ id: snap.id, action: 'skipped_unrecoverable', reasons });
    }
  }

  for (const seed of teamSeeds) {
    if (!seenTeamIds.has(seed.id)) {
      teamWrites.push({ id: seed.id, doc: seed });
      teamSummary.items.push({
        id: seed.id,
        action: 'add_missing_seed',
        reasons: ['missing_seed_document'],
      });
    }
  }
  teamSummary.writeCount = teamWrites.length;

  // 2. Inspect & repair articles ONLY
  const articleCol = db.collection(COLLECTIONS.articles);
  const articleSnap = await articleCol.get();
  const articleSummary: RepairCollectionSummary = {
    collection: COLLECTIONS.articles,
    inspectedCount: articleSnap.size,
    writeCount: 0,
    items: [],
  };
  const articleWrites: Array<{ id: string; doc: ArticleDocument }> = [];
  const seenArticleIds = new Set<string>();

  for (const snap of articleSnap.docs) {
    seenArticleIds.add(snap.id);
    const data = snap.data();
    const reasons = findArticleIssues(snap.id, data);
    if (reasons.length === 0) {
      articleSummary.items.push({ id: snap.id, action: 'ok', reasons: [] });
      continue;
    }

    const matchingSeed = articleSeedMap.get(snap.id);
    if (matchingSeed) {
      articleWrites.push({ id: snap.id, doc: repairArticleDocWithSeed(data, matchingSeed) });
      articleSummary.items.push({ id: snap.id, action: 'repair_from_seed', reasons });
      continue;
    }

    const fallbackDoc = repairCustomArticleDoc(snap.id, data);
    if (fallbackDoc) {
      articleWrites.push({ id: snap.id, doc: fallbackDoc });
      articleSummary.items.push({ id: snap.id, action: 'repair_from_en_fallback', reasons });
    } else {
      articleSummary.items.push({ id: snap.id, action: 'skipped_unrecoverable', reasons });
    }
  }

  for (const seed of articleSeeds) {
    if (!seenArticleIds.has(seed.id)) {
      articleWrites.push({ id: seed.id, doc: seed });
      articleSummary.items.push({
        id: seed.id,
        action: 'add_missing_seed',
        reasons: ['missing_seed_document'],
      });
    }
  }
  articleSummary.writeCount = articleWrites.length;

  if (!dryRun) {
    for (let i = 0; i < teamWrites.length; i += 400) {
      const batch = db.batch();
      for (const entry of teamWrites.slice(i, i + 400)) {
        batch.set(teamCol.doc(entry.id), entry.doc);
      }
      await batch.commit();
    }
    for (let i = 0; i < articleWrites.length; i += 400) {
      const batch = db.batch();
      for (const entry of articleWrites.slice(i, i + 400)) {
        batch.set(articleCol.doc(entry.id), entry.doc);
      }
      await batch.commit();
    }
  }

  return {
    dryRun,
    projectId,
    collections: [teamSummary, articleSummary],
  };
}
