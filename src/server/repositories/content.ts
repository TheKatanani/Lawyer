import 'server-only';
import {
  appendAuditLog,
  getAdminByUid,
  getArticleBySlugOrId,
  getArticleDoc,
  getServiceBySlugOrId,
  getServiceDoc,
  getTeamMemberBySlugOrId,
  getTeamMemberDoc,
  listArticleDocs,
  listPublishedArticleDocs,
  listPublishedServiceDocs,
  listPublishedTeamMemberDocs,
  listServiceDocs,
  listTeamMemberDocs,
  saveArticleDoc,
  saveServiceDoc,
  saveTeamMemberDoc,
} from '../db/dal';
import {
  ArticleDocument,
  AudienceTag,
  PublicContentProjection,
  ServiceDocument,
  SupportedLocale,
  TeamMemberDocument,
} from '../types';
import { assertCapability } from '../permissions/rbac';
import { computeArticleReadingTimeMinutes } from '@/lib/reading-time';

function isObj(val: unknown): val is Record<string, any> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function asNonEmptyStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function logMalformedContent(
  level: 'warn' | 'error',
  entityType: string,
  docId: string,
  detail: Record<string, unknown>
) {
  const fn = level === 'error' ? console.error : console.warn;
  fn(`[CONTENT_DOC_${level === 'error' ? 'SKIPPED' : 'RESILIENT_FALLBACK'}]`, {
    entityType,
    docId,
    ...detail,
  });
}

function pickLocalizedText(
  entityType: string,
  docId: string,
  locale: SupportedLocale,
  field: string,
  primaryVal: unknown,
  enFallbackVal?: unknown
): string {
  const primary = asNonEmptyStr(primaryVal);
  if (primary) return primary;

  if (primaryVal !== undefined && primaryVal !== null && typeof primaryVal !== 'string') {
    logMalformedContent('warn', entityType, docId, {
      locale,
      field,
      reason: `Expected string, got ${typeof primaryVal}`,
    });
  }

  if (locale === 'ar') {
    const enVal = asNonEmptyStr(enFallbackVal);
    if (enVal) {
      logMalformedContent('warn', entityType, docId, {
        locale,
        field,
        reason: 'Missing or malformed Arabic field; falling back to English',
      });
      return enVal;
    }
  }

  return '';
}

function coerceStringArray(val: unknown): string[] | null {
  if (!Array.isArray(val)) return null;
  return val
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((s) => s.trim());
}

function pickLocalizedStringArray(
  entityType: string,
  docId: string,
  locale: SupportedLocale,
  field: string,
  primaryVal: unknown,
  enFallbackVal?: unknown
): string[] {
  const primary = coerceStringArray(primaryVal);
  if (primary !== null && (primary.length > 0 || locale !== 'ar')) {
    return primary;
  }

  if (primaryVal !== undefined && primaryVal !== null && !Array.isArray(primaryVal)) {
    logMalformedContent('warn', entityType, docId, {
      locale,
      field,
      reason: `Expected string[], got ${typeof primaryVal}`,
    });
  }

  if (locale === 'ar') {
    const enArr = coerceStringArray(enFallbackVal);
    if (enArr && enArr.length > 0) {
      logMalformedContent('warn', entityType, docId, {
        locale,
        field,
        reason: 'Missing or malformed Arabic list; falling back to English list',
      });
      return enArr;
    }
  }

  return primary || [];
}

function sanitizeBlocks(val: unknown): any[] | null {
  if (!Array.isArray(val)) return null;
  return val
    .filter((b) => isObj(b) && typeof b.type === 'string')
    .map((b, idx) => {
      const rawData = isObj(b.data) ? b.data : {};
      const cleanData: Record<string, any> = { ...rawData };
      if (cleanData.text !== undefined && typeof cleanData.text !== 'string') {
        cleanData.text = String(cleanData.text ?? '');
      }
      if (cleanData.items !== undefined) {
        cleanData.items = Array.isArray(cleanData.items)
          ? cleanData.items.filter((it: unknown) => typeof it === 'string' || isObj(it))
          : [];
      }
      return {
        id: asNonEmptyStr(b.id) || `block-${idx}`,
        type: b.type,
        data: cleanData,
      };
    });
}

function pickLocalizedBlocks(
  entityType: string,
  docId: string,
  locale: SupportedLocale,
  primaryVal: unknown,
  enFallbackVal?: unknown
): any[] {
  const primary = sanitizeBlocks(primaryVal);
  if (primary && (primary.length > 0 || locale !== 'ar')) {
    return primary;
  }

  if (primaryVal !== undefined && primaryVal !== null && !Array.isArray(primaryVal)) {
    logMalformedContent('warn', entityType, docId, {
      locale,
      field: 'blocks',
      reason: `Expected blocks[], got ${typeof primaryVal}`,
    });
  }

  if (locale === 'ar') {
    const enBlocks = sanitizeBlocks(enFallbackVal);
    if (enBlocks && enBlocks.length > 0) {
      logMalformedContent('warn', entityType, docId, {
        locale,
        field: 'blocks',
        reason: 'Missing or malformed Arabic blocks; falling back to English blocks',
      });
      return enBlocks;
    }
  }

  return primary || [];
}

function resolveRevision(
  doc: { locales?: Record<string, any>; revisions?: Record<string, any> },
  locale: SupportedLocale
): { ptr: Record<string, any> | null; rev: Record<string, any> | null } {
  const locales = isObj(doc.locales) ? doc.locales : {};
  const revisions = isObj(doc.revisions) ? doc.revisions : {};
  const ptr = isObj(locales[locale]) ? locales[locale] : null;
  if (!ptr) return { ptr: null, rev: null };

  const candidates = [ptr.publishedRevisionId, ptr.approvedRevisionId, ptr.draftRevisionId].filter(
    (id): id is string => typeof id === 'string' && id.trim().length > 0
  );

  for (const revId of candidates) {
    const candidate = revisions[revId];
    if (isObj(candidate)) {
      return { ptr, rev: candidate };
    }
  }

  // Fallback: locate any revision matching the requested locale inside revisions map
  for (const candidate of Object.values(revisions)) {
    if (isObj(candidate) && candidate.locale === locale) {
      return { ptr, rev: candidate };
    }
  }

  return { ptr, rev: null };
}

function safeIsoTimestamp(value: unknown): string {
  if (typeof value === 'string' && !Number.isNaN(new Date(value).getTime())) {
    return value;
  }
  return new Date().toISOString();
}

function projectService(
  doc: ServiceDocument,
  locale: SupportedLocale
): PublicContentProjection | null {
  if (!isObj(doc) || !doc.isPublished) return null;
  const { ptr: arPtr, rev: arRev } = resolveRevision(doc, 'ar');
  const { ptr: enPtr, rev: enRev } = resolveRevision(doc, 'en');

  if (!arRev && !enRev) {
    logMalformedContent('error', 'service', doc.id || 'unknown', {
      reason: 'Both Arabic and English revisions are missing or malformed',
    });
    return null;
  }

  const primaryRev = locale === 'ar' ? arRev : enRev;
  if (!primaryRev && !(locale === 'ar' && enRev)) {
    logMalformedContent('error', 'service', doc.id, {
      locale,
      reason: 'Missing published revision for requested locale',
    });
    return null;
  }

  if (locale === 'ar' && !arRev && enRev) {
    logMalformedContent('warn', 'service', doc.id, {
      locale,
      reason: 'Missing or malformed Arabic revision; falling back to English',
    });
  }

  const rev = primaryRev || enRev!;
  const slug =
    pickLocalizedText('service', doc.id, locale, 'slug', rev.slug, enRev?.slug) ||
    asNonEmptyStr(arPtr?.slug) ||
    asNonEmptyStr(enPtr?.slug) ||
    doc.id;
  const title = pickLocalizedText('service', doc.id, locale, 'title', rev.title, enRev?.title);
  if (!title || !slug) {
    logMalformedContent('error', 'service', doc.id, {
      locale,
      reason: 'Service missing required title/slug in both target locale and English fallback',
    });
    return null;
  }

  const summary = pickLocalizedText('service', doc.id, locale, 'summary', rev.summary, enRev?.summary);
  const arSlug = asNonEmptyStr(arRev?.slug) || asNonEmptyStr(arPtr?.slug) || asNonEmptyStr(enRev?.slug) || doc.id;
  const enSlug = asNonEmptyStr(enRev?.slug) || asNonEmptyStr(enPtr?.slug) || doc.id;
  const seoPrimary = isObj(rev.seo) ? rev.seo : {};
  const seoEn = isObj(enRev?.seo) ? enRev!.seo : {};

  return {
    projectionId: `service_${doc.id}_${locale}`,
    entityType: 'service',
    entityId: doc.id,
    locale,
    slug,
    title,
    summary,
    blocks: pickLocalizedBlocks('service', doc.id, locale, rev.blocks, enRev?.blocks),
    metadata: {
      audiences: Array.isArray(doc.audiences) ? doc.audiences : [],
      sortOrder: typeof doc.sortOrder === 'number' ? doc.sortOrder : 999,
      iconName: doc.iconName,
      deliverables: pickLocalizedStringArray(
        'service',
        doc.id,
        locale,
        'deliverables',
        rev.deliverables,
        enRev?.deliverables
      ),
      problems: pickLocalizedStringArray(
        'service',
        doc.id,
        locale,
        'prerequisites',
        rev.prerequisites,
        enRev?.prerequisites
      ),
      methodologySteps: Array.isArray(rev.methodologySteps)
        ? rev.methodologySteps
        : Array.isArray(enRev?.methodologySteps)
        ? enRev!.methodologySteps
        : [],
      valueToClient: pickLocalizedText(
        'service',
        doc.id,
        locale,
        'valueToClient',
        rev.valueToClient,
        enRev?.valueToClient
      ),
    },
    seo: {
      title:
        pickLocalizedText('service', doc.id, locale, 'seo.title', seoPrimary.title, seoEn.title) ||
        title,
      description:
        pickLocalizedText(
          'service',
          doc.id,
          locale,
          'seo.description',
          seoPrimary.description,
          seoEn.description
        ) || summary,
      canonicalPath: `/${locale}/services/${slug}`,
      alternatePaths: {
        ar: `/ar/services/${arSlug}`,
        en: `/en/services/${enSlug}`,
      },
    },
    publishedAt: safeIsoTimestamp(doc.updatedAt),
    version: typeof doc.version === 'number' ? doc.version : 1,
  };
}

function projectTeamMember(
  doc: TeamMemberDocument,
  locale: SupportedLocale
): PublicContentProjection | null {
  if (!isObj(doc) || !doc.isPublished) return null;
  const { ptr: arPtr, rev: arRev } = resolveRevision(doc, 'ar');
  const { ptr: enPtr, rev: enRev } = resolveRevision(doc, 'en');

  if (!arRev && !enRev) {
    logMalformedContent('error', 'teamMember', doc.id || 'unknown', {
      reason: 'Both Arabic and English revisions are missing or malformed',
    });
    return null;
  }

  const primaryRev = locale === 'ar' ? arRev : enRev;
  if (!primaryRev && !(locale === 'ar' && enRev)) {
    logMalformedContent('error', 'teamMember', doc.id, {
      locale,
      reason: 'Missing published revision for requested locale',
    });
    return null;
  }

  if (locale === 'ar' && !arRev && enRev) {
    logMalformedContent('warn', 'teamMember', doc.id, {
      locale,
      reason: 'Missing or malformed Arabic revision; falling back to English',
    });
  }

  const rev = primaryRev || enRev!;
  const slug =
    pickLocalizedText('teamMember', doc.id, locale, 'slug', rev.slug, enRev?.slug) ||
    asNonEmptyStr(arPtr?.slug) ||
    asNonEmptyStr(enPtr?.slug) ||
    doc.id;
  const fullName = pickLocalizedText(
    'teamMember',
    doc.id,
    locale,
    'fullName',
    rev.fullName || rev.title,
    enRev?.fullName || enRev?.title
  );

  if (!fullName || !slug) {
    logMalformedContent('error', 'teamMember', doc.id, {
      locale,
      reason: 'Team member missing fullName/slug in both target locale and English fallback',
    });
    return null;
  }

  const summary = pickLocalizedText(
    'teamMember',
    doc.id,
    locale,
    'summary',
    rev.summary,
    enRev?.summary
  );
  const positionTitle = pickLocalizedText(
    'teamMember',
    doc.id,
    locale,
    'positionTitle',
    rev.positionTitle,
    enRev?.positionTitle
  );
  const arSlug =
    asNonEmptyStr(arRev?.slug) || asNonEmptyStr(arPtr?.slug) || asNonEmptyStr(enRev?.slug) || doc.id;
  const enSlug = asNonEmptyStr(enRev?.slug) || asNonEmptyStr(enPtr?.slug) || doc.id;
  const seoPrimary = isObj(rev.seo) ? rev.seo : {};
  const seoEn = isObj(enRev?.seo) ? enRev!.seo : {};

  return {
    projectionId: `teamMember_${doc.id}_${locale}`,
    entityType: 'teamMember',
    entityId: doc.id,
    locale,
    slug,
    title: fullName,
    summary,
    blocks: pickLocalizedBlocks('teamMember', doc.id, locale, rev.blocks, enRev?.blocks),
    metadata: {
      sortOrder: typeof doc.sortOrder === 'number' ? doc.sortOrder : 999,
      fullName,
      positionTitle,
      practiceAreas: pickLocalizedStringArray(
        'teamMember',
        doc.id,
        locale,
        'practiceAreas',
        rev.practiceAreas,
        enRev?.practiceAreas
      ),
      spokenLanguages: pickLocalizedStringArray(
        'teamMember',
        doc.id,
        locale,
        'spokenLanguages',
        rev.spokenLanguages,
        enRev?.spokenLanguages
      ),
      verifiedCredentials: pickLocalizedStringArray(
        'teamMember',
        doc.id,
        locale,
        'verifiedCredentials',
        rev.verifiedCredentials,
        enRev?.verifiedCredentials
      ),
      portraitAssetId: asNonEmptyStr(rev.portraitAssetId) || asNonEmptyStr(enRev?.portraitAssetId) || undefined,
      portraitAlt: asNonEmptyStr(rev.portraitAlt) || undefined,
      portraitDecorative: Boolean(rev.portraitDecorative),
    },
    seo: {
      title:
        pickLocalizedText('teamMember', doc.id, locale, 'seo.title', seoPrimary.title, seoEn.title) ||
        fullName,
      description:
        pickLocalizedText(
          'teamMember',
          doc.id,
          locale,
          'seo.description',
          seoPrimary.description,
          seoEn.description
        ) || summary,
      canonicalPath: `/${locale}/team/${slug}`,
      alternatePaths: {
        ar: `/ar/team/${arSlug}`,
        en: `/en/team/${enSlug}`,
      },
    },
    publishedAt: safeIsoTimestamp(doc.updatedAt),
    version: typeof doc.version === 'number' ? doc.version : 1,
  };
}

function projectArticle(
  doc: ArticleDocument,
  locale: SupportedLocale
): PublicContentProjection | null {
  if (!isObj(doc) || !doc.isPublished) return null;
  const { ptr: arPtr, rev: arRev } = resolveRevision(doc, 'ar');
  const { ptr: enPtr, rev: enRev } = resolveRevision(doc, 'en');

  if (!arRev && !enRev) {
    logMalformedContent('error', 'article', doc.id || 'unknown', {
      reason: 'Both Arabic and English revisions are missing or malformed',
    });
    return null;
  }

  const primaryRev = locale === 'ar' ? arRev : enRev;
  if (!primaryRev && !(locale === 'ar' && enRev)) {
    logMalformedContent('error', 'article', doc.id, {
      locale,
      reason: 'Missing published revision for requested locale',
    });
    return null;
  }

  if (locale === 'ar' && !arRev && enRev) {
    logMalformedContent('warn', 'article', doc.id, {
      locale,
      reason: 'Missing or malformed Arabic revision; falling back to English',
    });
  }

  const rev = primaryRev || enRev!;
  const slug =
    pickLocalizedText('article', doc.id, locale, 'slug', rev.slug, enRev?.slug) ||
    asNonEmptyStr(arPtr?.slug) ||
    asNonEmptyStr(enPtr?.slug) ||
    doc.id;
  const title = pickLocalizedText('article', doc.id, locale, 'title', rev.title, enRev?.title);

  if (!title || !slug) {
    logMalformedContent('error', 'article', doc.id, {
      locale,
      reason: 'Article missing required title/slug in both target locale and English fallback',
    });
    return null;
  }

  const summary = pickLocalizedText('article', doc.id, locale, 'summary', rev.summary, enRev?.summary);
  const blocks = pickLocalizedBlocks('article', doc.id, locale, rev.blocks, enRev?.blocks);
  const arSlug =
    asNonEmptyStr(arRev?.slug) || asNonEmptyStr(arPtr?.slug) || asNonEmptyStr(enRev?.slug) || doc.id;
  const enSlug = asNonEmptyStr(enRev?.slug) || asNonEmptyStr(enPtr?.slug) || doc.id;
  const seoPrimary = isObj(rev.seo) ? rev.seo : {};
  const seoEn = isObj(enRev?.seo) ? enRev!.seo : {};

  return {
    projectionId: `article_${doc.id}_${locale}`,
    entityType: 'article',
    entityId: doc.id,
    locale,
    slug,
    title,
    summary,
    blocks,
    metadata: {
      readingTimeMinutes: computeArticleReadingTimeMinutes(summary, blocks),
      categoryIds: Array.isArray(doc.categoryIds) ? doc.categoryIds : [],
      authorTeamMemberId: asNonEmptyStr(doc.authorTeamMemberId) || undefined,
      relatedServiceIds: Array.isArray(doc.relatedServiceIds) ? doc.relatedServiceIds : [],
      coverAssetId: asNonEmptyStr(rev.coverAssetId) || asNonEmptyStr(enRev?.coverAssetId) || undefined,
      coverAlt: asNonEmptyStr(rev.coverAlt) || undefined,
      coverDecorative: Boolean(rev.coverDecorative),
    },
    seo: {
      title:
        pickLocalizedText('article', doc.id, locale, 'seo.title', seoPrimary.title, seoEn.title) ||
        title,
      description:
        pickLocalizedText(
          'article',
          doc.id,
          locale,
          'seo.description',
          seoPrimary.description,
          seoEn.description
        ) || summary,
      canonicalPath: `/${locale}/insights/${slug}`,
      alternatePaths: {
        ar: `/ar/insights/${arSlug}`,
        en: `/en/insights/${enSlug}`,
      },
    },
    publishedAt: safeIsoTimestamp(doc.publishedAt || doc.updatedAt),
    version: typeof doc.version === 'number' ? doc.version : 1,
  };
}

function safeProject<T>(
  entityType: string,
  docId: string,
  fn: () => PublicContentProjection | null
): PublicContentProjection | null {
  try {
    return fn();
  } catch (err) {
    console.error('[CONTENT_PROJECTION_ERROR]', {
      entityType,
      docId,
      error: (err as Error)?.message || String(err),
    });
    return null;
  }
}

export async function getPublishedProjection(
  entityType: string,
  slug: string,
  locale: SupportedLocale
): Promise<PublicContentProjection | null> {
  if (entityType === 'service') {
    const doc = await getServiceBySlugOrId(slug);
    return doc ? safeProject('service', doc.id, () => projectService(doc, locale)) : null;
  }
  if (entityType === 'teamMember') {
    const doc = await getTeamMemberBySlugOrId(slug);
    return doc ? safeProject('teamMember', doc.id, () => projectTeamMember(doc, locale)) : null;
  }
  if (entityType === 'article') {
    const doc = await getArticleBySlugOrId(slug);
    return doc ? safeProject('article', doc.id, () => projectArticle(doc, locale)) : null;
  }
  return null;
}

export async function listPublishedProjections(
  entityType: string,
  locale: SupportedLocale,
  audienceFilter?: AudienceTag
): Promise<PublicContentProjection[]> {
  if (entityType === 'service') {
    const docs = await listPublishedServiceDocs();
    return docs
      .map((d) => safeProject('service', d?.id || 'unknown', () => projectService(d, locale)))
      .filter((p): p is PublicContentProjection => {
        if (!p) return false;
        if (audienceFilter && p.metadata?.audiences) {
          return p.metadata.audiences.includes(audienceFilter);
        }
        return true;
      })
      .sort((a, b) => (a.metadata?.sortOrder || 0) - (b.metadata?.sortOrder || 0));
  }

  if (entityType === 'teamMember') {
    const docs = await listPublishedTeamMemberDocs();
    return docs
      .map((d) => safeProject('teamMember', d?.id || 'unknown', () => projectTeamMember(d, locale)))
      .filter((p): p is PublicContentProjection => Boolean(p))
      .sort((a, b) => (a.metadata?.sortOrder || 0) - (b.metadata?.sortOrder || 0));
  }

  if (entityType === 'article') {
    const docs = await listPublishedArticleDocs();
    return docs
      .map((d) => safeProject('article', d?.id || 'unknown', () => projectArticle(d, locale)))
      .filter((p): p is PublicContentProjection => Boolean(p));
  }

  return [];
}

export async function listAllPublishedProjections(): Promise<PublicContentProjection[]> {
  const [svcAr, svcEn, tmAr, tmEn, artAr, artEn] = await Promise.all([
    listPublishedProjections('service', 'ar'),
    listPublishedProjections('service', 'en'),
    listPublishedProjections('teamMember', 'ar'),
    listPublishedProjections('teamMember', 'en'),
    listPublishedProjections('article', 'ar'),
    listPublishedProjections('article', 'en'),
  ]);
  return [...svcAr, ...svcEn, ...tmAr, ...tmEn, ...artAr, ...artEn];
}

export async function getAllServices(): Promise<ServiceDocument[]> {
  return listServiceDocs();
}

export async function getServiceById(id: string): Promise<ServiceDocument | null> {
  return getServiceDoc(id);
}

export async function getAllTeamMembers(): Promise<TeamMemberDocument[]> {
  return listTeamMemberDocs();
}

export async function getAllArticles(): Promise<ArticleDocument[]> {
  return listArticleDocs();
}

export async function publishServicePaired(id: string, actorUid: string) {
  const actor = await getAdminByUid(actorUid);
  if (!actor) throw new Error('Unauthorized');
  assertCapability(actor.role, 'content.publish');

  const service = await getServiceDoc(id);
  if (!service) throw new Error('Service not found');

  const arRevId = service.locales.ar.approvedRevisionId || service.locales.ar.draftRevisionId;
  const enRevId = service.locales.en.approvedRevisionId || service.locales.en.draftRevisionId;

  const arRev = service.revisions?.[arRevId];
  const enRev = service.revisions?.[enRevId];

  if (!arRev || !enRev) {
    throw new Error(
      'Publication blocked: Both Arabic and English approved revisions are strictly required.'
    );
  }

  service.locales.ar.publishedRevisionId = arRev.id;
  service.locales.ar.workflow = 'approved';
  service.locales.en.publishedRevisionId = enRev.id;
  service.locales.en.workflow = 'approved';
  service.isPublished = true;
  service.version += 1;
  service.updatedAt = new Date().toISOString();
  service.updatedBy = actorUid;

  await saveServiceDoc(service);
  await appendAuditLog({
    actorUid,
    actorEmail: actor.email,
    action: 'SERVICE_PUBLISHED_PAIRED',
    targetType: 'service',
    targetId: id,
    details: { arRevId: arRev.id, enRevId: enRev.id, version: service.version },
    createdAt: service.updatedAt,
  });

  return { success: true, version: service.version };
}

export async function unpublishService(id: string, actorUid: string) {
  const actor = await getAdminByUid(actorUid);
  if (!actor) throw new Error('Unauthorized');
  assertCapability(actor.role, 'content.publish');

  const service = await getServiceDoc(id);
  if (!service) throw new Error('Service not found');

  service.locales.ar.publishedRevisionId = undefined;
  service.locales.en.publishedRevisionId = undefined;
  service.isPublished = false;
  service.version += 1;
  service.updatedAt = new Date().toISOString();
  service.updatedBy = actorUid;

  await saveServiceDoc(service);
  await appendAuditLog({
    actorUid,
    actorEmail: actor.email,
    action: 'SERVICE_UNPUBLISHED',
    targetType: 'service',
    targetId: id,
    details: { version: service.version },
    createdAt: service.updatedAt,
  });

  return { success: true };
}

export async function publishTeamMemberPaired(id: string, actorUid: string) {
  const actor = await getAdminByUid(actorUid);
  if (!actor) throw new Error('Unauthorized');
  assertCapability(actor.role, 'content.publish');

  const member = await getTeamMemberDoc(id);
  if (!member) throw new Error('Team member not found');

  const arRevId = member.locales.ar.approvedRevisionId || member.locales.ar.draftRevisionId;
  const enRevId = member.locales.en.approvedRevisionId || member.locales.en.draftRevisionId;

  const arRev = member.revisions?.[arRevId];
  const enRev = member.revisions?.[enRevId];

  if (!arRev || !enRev) {
    throw new Error('Publication blocked: Both Arabic and English revisions are strictly required.');
  }

  member.locales.ar.publishedRevisionId = arRev.id;
  member.locales.ar.workflow = 'approved';
  member.locales.en.publishedRevisionId = enRev.id;
  member.locales.en.workflow = 'approved';
  member.isPublished = true;
  member.version += 1;
  member.updatedAt = new Date().toISOString();
  member.updatedBy = actorUid;

  await saveTeamMemberDoc(member);
  await appendAuditLog({
    actorUid,
    actorEmail: actor.email,
    action: 'TEAM_MEMBER_PUBLISHED_PAIRED',
    targetType: 'teamMember',
    targetId: id,
    details: { arRevId: arRev.id, enRevId: enRev.id, version: member.version },
    createdAt: member.updatedAt,
  });

  return { success: true, version: member.version };
}

export async function unpublishTeamMember(id: string, actorUid: string) {
  const actor = await getAdminByUid(actorUid);
  if (!actor) throw new Error('Unauthorized');
  assertCapability(actor.role, 'content.publish');

  const member = await getTeamMemberDoc(id);
  if (!member) throw new Error('Team member not found');

  member.locales.ar.publishedRevisionId = undefined;
  member.locales.en.publishedRevisionId = undefined;
  member.isPublished = false;
  member.version += 1;
  member.updatedAt = new Date().toISOString();
  member.updatedBy = actorUid;

  await saveTeamMemberDoc(member);
  await appendAuditLog({
    actorUid,
    actorEmail: actor.email,
    action: 'TEAM_MEMBER_UNPUBLISHED',
    targetType: 'teamMember',
    targetId: id,
    details: { version: member.version },
    createdAt: member.updatedAt,
  });

  return { success: true };
}

export async function publishArticlePaired(id: string, actorUid: string) {
  const actor = await getAdminByUid(actorUid);
  if (!actor) throw new Error('Unauthorized');
  assertCapability(actor.role, 'content.publish');

  const article = await getArticleDoc(id);
  if (!article) throw new Error('Article not found');

  const arRevId = article.locales.ar.approvedRevisionId || article.locales.ar.draftRevisionId;
  const enRevId = article.locales.en.approvedRevisionId || article.locales.en.draftRevisionId;

  const arRev = article.revisions?.[arRevId];
  const enRev = article.revisions?.[enRevId];

  if (!arRev || !enRev) {
    throw new Error('Publication blocked: Both Arabic and English article revisions are required.');
  }

  const now = new Date().toISOString();
  article.locales.ar.publishedRevisionId = arRev.id;
  article.locales.ar.workflow = 'approved';
  article.locales.en.publishedRevisionId = enRev.id;
  article.locales.en.workflow = 'approved';
  article.isPublished = true;
  article.version += 1;
  article.publishedAt = article.publishedAt || now;
  article.updatedAt = now;
  article.updatedBy = actorUid;

  await saveArticleDoc(article);
  await appendAuditLog({
    actorUid,
    actorEmail: actor.email,
    action: 'ARTICLE_PUBLISHED_PAIRED',
    targetType: 'article',
    targetId: id,
    details: { arRevId: arRev.id, enRevId: enRev.id, version: article.version },
    createdAt: now,
  });

  return { success: true, version: article.version };
}

export async function unpublishArticle(id: string, actorUid: string) {
  const actor = await getAdminByUid(actorUid);
  if (!actor) throw new Error('Unauthorized');
  assertCapability(actor.role, 'content.publish');

  const article = await getArticleDoc(id);
  if (!article) throw new Error('Article not found');

  article.locales.ar.publishedRevisionId = undefined;
  article.locales.en.publishedRevisionId = undefined;
  article.isPublished = false;
  article.version += 1;
  article.updatedAt = new Date().toISOString();
  article.updatedBy = actorUid;

  await saveArticleDoc(article);
  await appendAuditLog({
    actorUid,
    actorEmail: actor.email,
    action: 'ARTICLE_UNPUBLISHED',
    targetType: 'article',
    targetId: id,
    details: { version: article.version },
    createdAt: article.updatedAt,
  });

  return { success: true };
}
