import 'server-only';
import { FieldPath } from 'firebase-admin/firestore';
import { COLLECTIONS, SITE_SETTINGS_DOC_ID, getDb } from './firestore';
import {
  AdminUser,
  ArticleDocument,
  AuditLogEntry,
  ConsultationRequest,
  ContactRequest,
  MediaAsset,
  OutboxJob,
  PaymentRequest,
  ServiceDocument,
  SiteSettings,
  TeamMemberDocument,
} from '../types';
import { unsealPaymentToken } from '../payments/tokens';

// ---------------------------------------------------------------------------
// 1. Site Settings (siteSettings/global)
// ---------------------------------------------------------------------------
export async function getSiteSettings(): Promise<SiteSettings> {
  const snap = await getDb()
    .collection(COLLECTIONS.siteSettings)
    .doc(SITE_SETTINGS_DOC_ID)
    .get();

  if (!snap.exists) {
    throw new Error(
      'Site settings document (siteSettings/global) does not exist in Firestore. Run "npm run seed" first.'
    );
  }

  return snap.data() as SiteSettings;
}

export async function getSiteSettingsOrNull(): Promise<SiteSettings | null> {
  const snap = await getDb()
    .collection(COLLECTIONS.siteSettings)
    .doc(SITE_SETTINGS_DOC_ID)
    .get();
  return snap.exists ? (snap.data() as SiteSettings) : null;
}

export async function updateSiteSettings(patch: Partial<SiteSettings>): Promise<SiteSettings> {
  const docRef = getDb().collection(COLLECTIONS.siteSettings).doc(SITE_SETTINGS_DOC_ID);
  const snap = await docRef.get();
  const current = snap.exists ? (snap.data() as SiteSettings) : ({} as SiteSettings);
  const next = { ...current, ...patch } as SiteSettings;
  await docRef.set(next, { merge: false });
  return next;
}

// ---------------------------------------------------------------------------
// 2. Services (services/{id}, embedded revisions map)
// ---------------------------------------------------------------------------
export async function listServiceDocs(): Promise<ServiceDocument[]> {
  const snap = await getDb().collection(COLLECTIONS.services).get();
  return snap.docs
    .map((d) => d.data() as ServiceDocument)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
}

export async function listPublishedServiceDocs(): Promise<ServiceDocument[]> {
  const snap = await getDb()
    .collection(COLLECTIONS.services)
    .where('isPublished', '==', true)
    .get();
  return snap.docs
    .map((d) => d.data() as ServiceDocument)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
}

export async function getServiceDoc(id: string): Promise<ServiceDocument | null> {
  if (!id) return null;
  const snap = await getDb().collection(COLLECTIONS.services).doc(id).get();
  return snap.exists ? (snap.data() as ServiceDocument) : null;
}

export async function getServiceBySlugOrId(slugOrId: string): Promise<ServiceDocument | null> {
  if (!slugOrId) return null;
  const direct = await getServiceDoc(slugOrId);
  if (direct) return direct;
  const all = await listServiceDocs();
  return (
    all.find(
      (s) => s.locales?.ar?.slug === slugOrId || s.locales?.en?.slug === slugOrId
    ) || null
  );
}

export async function saveServiceDoc(doc: ServiceDocument): Promise<void> {
  await getDb().collection(COLLECTIONS.services).doc(doc.id).set(doc);
}

export async function deleteServiceDoc(id: string): Promise<void> {
  await getDb().collection(COLLECTIONS.services).doc(id).delete();
}

function coerceIsoTimestamp(value: unknown, fallback = '1970-01-01T00:00:00.000Z'): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed && !Number.isNaN(new Date(trimmed).getTime())) {
      return trimmed;
    }
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (value && typeof value === 'object') {
    const v = value as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof v.toDate === 'function') {
      try {
        const d = v.toDate();
        if (d instanceof Date && !Number.isNaN(d.getTime())) return d.toISOString();
      } catch {
        // Ignore malformed Timestamp.toDate()
      }
    }
    const sec = typeof v.seconds === 'number' ? v.seconds : typeof v._seconds === 'number' ? v._seconds : NaN;
    if (Number.isFinite(sec)) {
      const d = new Date(sec * 1000);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  }
  return fallback;
}

function isPlainRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeTeamMemberSnap(docId: string, raw: unknown): TeamMemberDocument | null {
  if (!isPlainRecord(raw)) {
    console.error('[FIRESTORE_DOC_MALFORMED]', {
      collection: COLLECTIONS.teamMembers,
      docId,
      reason: 'Document payload is not an object',
    });
    return null;
  }
  const nowIso = new Date().toISOString();
  const safeId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : docId;
  const locales = isPlainRecord(raw.locales) ? raw.locales : {};
  const revisions = isPlainRecord(raw.revisions) ? raw.revisions : {};

  if (!isPlainRecord(raw.locales) || !isPlainRecord(raw.revisions)) {
    console.warn('[FIRESTORE_DOC_MALFORMED]', {
      collection: COLLECTIONS.teamMembers,
      docId: safeId,
      reason: 'Missing or invalid locales/revisions object',
    });
  }

  return {
    ...(raw as TeamMemberDocument),
    id: safeId,
    sortOrder: typeof raw.sortOrder === 'number' && Number.isFinite(raw.sortOrder) ? raw.sortOrder : 999,
    isPublished: Boolean(raw.isPublished),
    version: typeof raw.version === 'number' && Number.isFinite(raw.version) ? raw.version : 1,
    locales: locales as TeamMemberDocument['locales'],
    revisions: revisions as TeamMemberDocument['revisions'],
    createdAt: coerceIsoTimestamp(raw.createdAt, nowIso),
    updatedAt: coerceIsoTimestamp(raw.updatedAt, nowIso),
  };
}

function normalizeArticleSnap(docId: string, raw: unknown): ArticleDocument | null {
  if (!isPlainRecord(raw)) {
    console.error('[FIRESTORE_DOC_MALFORMED]', {
      collection: COLLECTIONS.articles,
      docId,
      reason: 'Document payload is not an object',
    });
    return null;
  }
  const nowIso = new Date().toISOString();
  const safeId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : docId;
  const locales = isPlainRecord(raw.locales) ? raw.locales : {};
  const revisions = isPlainRecord(raw.revisions) ? raw.revisions : {};

  if (!isPlainRecord(raw.locales) || !isPlainRecord(raw.revisions)) {
    console.warn('[FIRESTORE_DOC_MALFORMED]', {
      collection: COLLECTIONS.articles,
      docId: safeId,
      reason: 'Missing or invalid locales/revisions object',
    });
  }

  const createdAt = coerceIsoTimestamp(raw.createdAt, nowIso);
  const updatedAt = coerceIsoTimestamp(raw.updatedAt, createdAt);
  const publishedAt = raw.publishedAt ? coerceIsoTimestamp(raw.publishedAt, updatedAt) : undefined;

  return {
    ...(raw as ArticleDocument),
    id: safeId,
    categoryIds: Array.isArray(raw.categoryIds)
      ? raw.categoryIds.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : [],
    relatedServiceIds: Array.isArray(raw.relatedServiceIds)
      ? raw.relatedServiceIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    isPublished: Boolean(raw.isPublished),
    version: typeof raw.version === 'number' && Number.isFinite(raw.version) ? raw.version : 1,
    locales: locales as ArticleDocument['locales'],
    revisions: revisions as ArticleDocument['revisions'],
    createdAt,
    updatedAt,
    publishedAt,
  };
}

// ---------------------------------------------------------------------------
// 3. Team Members (teamMembers/{id}, embedded revisions map)
// ---------------------------------------------------------------------------
export async function listTeamMemberDocs(): Promise<TeamMemberDocument[]> {
  try {
    const snap = await getDb().collection(COLLECTIONS.teamMembers).get();
    return snap.docs
      .map((d) => normalizeTeamMemberSnap(d.id, d.data()))
      .filter((doc): doc is TeamMemberDocument => Boolean(doc))
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  } catch (err) {
    console.error('[FIRESTORE_READ_ERROR]', {
      collection: COLLECTIONS.teamMembers,
      op: 'listTeamMemberDocs',
      error: (err as Error)?.message || String(err),
    });
    return [];
  }
}

export async function listPublishedTeamMemberDocs(): Promise<TeamMemberDocument[]> {
  try {
    const snap = await getDb()
      .collection(COLLECTIONS.teamMembers)
      .where('isPublished', '==', true)
      .get();
    return snap.docs
      .map((d) => normalizeTeamMemberSnap(d.id, d.data()))
      .filter((doc): doc is TeamMemberDocument => Boolean(doc))
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  } catch (err) {
    console.error('[FIRESTORE_READ_ERROR]', {
      collection: COLLECTIONS.teamMembers,
      op: 'listPublishedTeamMemberDocs',
      error: (err as Error)?.message || String(err),
    });
    return [];
  }
}

export async function getTeamMemberDoc(id: string): Promise<TeamMemberDocument | null> {
  if (!id) return null;
  try {
    const snap = await getDb().collection(COLLECTIONS.teamMembers).doc(id).get();
    return snap.exists ? normalizeTeamMemberSnap(snap.id, snap.data()) : null;
  } catch (err) {
    console.error('[FIRESTORE_READ_ERROR]', {
      collection: COLLECTIONS.teamMembers,
      op: 'getTeamMemberDoc',
      docId: id,
      error: (err as Error)?.message || String(err),
    });
    return null;
  }
}

export async function getTeamMemberBySlugOrId(slugOrId: string): Promise<TeamMemberDocument | null> {
  if (!slugOrId) return null;
  const direct = await getTeamMemberDoc(slugOrId);
  if (direct) return direct;
  const all = await listTeamMemberDocs();
  return (
    all.find((m) => {
      if (m.id === slugOrId) return true;
      if (m.locales?.ar?.slug === slugOrId || m.locales?.en?.slug === slugOrId) return true;
      if (isPlainRecord(m.revisions)) {
        return Object.values(m.revisions).some(
          (rev) => isPlainRecord(rev) && typeof rev.slug === 'string' && rev.slug === slugOrId
        );
      }
      return false;
    }) || null
  );
}

export async function saveTeamMemberDoc(doc: TeamMemberDocument): Promise<void> {
  await getDb().collection(COLLECTIONS.teamMembers).doc(doc.id).set(doc);
}

export async function deleteTeamMemberDoc(id: string): Promise<void> {
  await getDb().collection(COLLECTIONS.teamMembers).doc(id).delete();
}

// ---------------------------------------------------------------------------
// 4. Articles / Insights (articles/{id}, embedded revisions map)
// ---------------------------------------------------------------------------
export async function listArticleDocs(): Promise<ArticleDocument[]> {
  try {
    const snap = await getDb().collection(COLLECTIONS.articles).get();
    return snap.docs
      .map((d) => normalizeArticleSnap(d.id, d.data()))
      .filter((doc): doc is ArticleDocument => Boolean(doc))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (err) {
    console.error('[FIRESTORE_READ_ERROR]', {
      collection: COLLECTIONS.articles,
      op: 'listArticleDocs',
      error: (err as Error)?.message || String(err),
    });
    return [];
  }
}

export async function listPublishedArticleDocs(): Promise<ArticleDocument[]> {
  try {
    const snap = await getDb()
      .collection(COLLECTIONS.articles)
      .where('isPublished', '==', true)
      .get();
    return snap.docs
      .map((d) => normalizeArticleSnap(d.id, d.data()))
      .filter((doc): doc is ArticleDocument => Boolean(doc))
      .sort(
        (a, b) =>
          new Date(b.publishedAt || b.createdAt).getTime() -
          new Date(a.publishedAt || a.createdAt).getTime()
      );
  } catch (err) {
    console.error('[FIRESTORE_READ_ERROR]', {
      collection: COLLECTIONS.articles,
      op: 'listPublishedArticleDocs',
      error: (err as Error)?.message || String(err),
    });
    return [];
  }
}

export async function getArticleDoc(id: string): Promise<ArticleDocument | null> {
  if (!id) return null;
  try {
    const snap = await getDb().collection(COLLECTIONS.articles).doc(id).get();
    return snap.exists ? normalizeArticleSnap(snap.id, snap.data()) : null;
  } catch (err) {
    console.error('[FIRESTORE_READ_ERROR]', {
      collection: COLLECTIONS.articles,
      op: 'getArticleDoc',
      docId: id,
      error: (err as Error)?.message || String(err),
    });
    return null;
  }
}

export async function getArticleBySlugOrId(slugOrId: string): Promise<ArticleDocument | null> {
  if (!slugOrId) return null;
  const direct = await getArticleDoc(slugOrId);
  if (direct) return direct;
  const all = await listArticleDocs();
  return (
    all.find((a) => {
      if (a.id === slugOrId) return true;
      if (a.locales?.ar?.slug === slugOrId || a.locales?.en?.slug === slugOrId) return true;
      if (isPlainRecord(a.revisions)) {
        return Object.values(a.revisions).some(
          (rev) => isPlainRecord(rev) && typeof rev.slug === 'string' && rev.slug === slugOrId
        );
      }
      return false;
    }) || null
  );
}

export async function saveArticleDoc(doc: ArticleDocument): Promise<void> {
  await getDb().collection(COLLECTIONS.articles).doc(doc.id).set(doc);
}

export async function deleteArticleDoc(id: string): Promise<void> {
  await getDb().collection(COLLECTIONS.articles).doc(id).delete();
}

export interface ContentImageAltInput {
  ar?: string;
  en?: string;
  decorative?: boolean;
}

/** Change only image values (and optional contextual alt metadata) on existing active revisions, without republishing copy. */
export async function updateContentImage(
  kind: 'article' | 'teamMember',
  id: string,
  imageUrl: string,
  alt?: ContentImageAltInput
): Promise<void> {
  const db = getDb();
  const collection = kind === 'article' ? COLLECTIONS.articles : COLLECTIONS.teamMembers;
  const field = kind === 'article' ? 'coverAssetId' : 'portraitAssetId';
  const altField = kind === 'article' ? 'coverAlt' : 'portraitAlt';
  const decorativeField = kind === 'article' ? 'coverDecorative' : 'portraitDecorative';
  const ref = db.collection(collection).doc(id);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const doc = snap.data() as ArticleDocument | TeamMemberDocument | undefined;
    if (!doc) throw new Error('Content not found.');
    const ids = new Set<string>();
    for (const locale of ['ar', 'en'] as const) {
      const pointer = doc.locales[locale];
      for (const id of [pointer?.publishedRevisionId, pointer?.draftRevisionId, pointer?.approvedRevisionId]) {
        if (id && doc.revisions[id]) ids.add(id);
      }
    }
    if (!ids.size) throw new Error('No editable revision was found.');
    for (const revisionId of ids) {
      const rev = doc.revisions[revisionId] as unknown as Record<string, unknown>;
      const prevUrl = typeof rev?.[field] === 'string' ? (rev[field] as string).trim() : '';
      tx.update(ref, new FieldPath('revisions', revisionId, field), imageUrl);
      if (alt !== undefined) {
        const revLocale = rev?.locale === 'en' ? 'en' : 'ar';
        const nextAlt = (revLocale === 'ar' ? alt.ar : alt.en)?.trim() || '';
        tx.update(ref, new FieldPath('revisions', revisionId, altField), nextAlt);
        tx.update(
          ref,
          new FieldPath('revisions', revisionId, decorativeField),
          Boolean(alt.decorative)
        );
      } else if (prevUrl !== imageUrl) {
        // Never keep old photo alt text when image URL changes without new alt metadata.
        tx.update(ref, new FieldPath('revisions', revisionId, altField), '');
        tx.update(ref, new FieldPath('revisions', revisionId, decorativeField), false);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// 5. Consultations (consultations/{id})
// ---------------------------------------------------------------------------
export async function listConsultations(): Promise<ConsultationRequest[]> {
  const snap = await getDb().collection(COLLECTIONS.consultations).get();
  return snap.docs
    .map((d) => d.data() as ConsultationRequest)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function getConsultationById(id: string): Promise<ConsultationRequest | null> {
  if (!id) return null;
  const snap = await getDb().collection(COLLECTIONS.consultations).doc(id).get();
  return snap.exists ? (snap.data() as ConsultationRequest) : null;
}

export async function saveConsultation(c: ConsultationRequest): Promise<void> {
  await getDb().collection(COLLECTIONS.consultations).doc(c.id).set(c);
}

export async function deleteConsultationById(id: string): Promise<void> {
  await getDb().collection(COLLECTIONS.consultations).doc(id).delete();
}

export async function allocateNextConsultationReference(): Promise<string> {
  const db = getDb();
  const year = new Date().getFullYear();
  const counterRef = db.collection(COLLECTIONS.counters).doc('consultations');
  const existingSnap = await db.collection(COLLECTIONS.consultations).get();

  const existingMax = existingSnap.docs.reduce((max, doc) => {
    const ref = String((doc.data() as ConsultationRequest)?.reference || '');
    const m = ref.match(/^CR-\d{4}-(\d+)$/);
    const n = m ? parseInt(m[1], 10) : 0;
    return n > max ? n : max;
  }, 0);

  const nextSeq = await db.runTransaction(async (tx) => {
    const snap = await tx.get(counterRef);
    const current = snap.exists ? Number(snap.data()?.seq || 0) : 0;
    const base = Math.max(current, existingMax);
    const next = base + 1;
    tx.set(counterRef, { seq: next, year, updatedAt: new Date().toISOString() });
    return next;
  });

  return `CR-${year}-${String(nextSeq).padStart(4, '0')}`;
}

// ---------------------------------------------------------------------------
// 6. Payment Requests (paymentRequests/{id})
// ---------------------------------------------------------------------------
export async function listPaymentRequests(): Promise<PaymentRequest[]> {
  const snap = await getDb().collection(COLLECTIONS.paymentRequests).get();
  return snap.docs
    .map((d) => d.data() as PaymentRequest)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function getPaymentRequestById(id: string): Promise<PaymentRequest | null> {
  if (!id) return null;
  const snap = await getDb().collection(COLLECTIONS.paymentRequests).doc(id).get();
  return snap.exists ? (snap.data() as PaymentRequest) : null;
}

export async function getPaymentRequestByToken(token: string): Promise<PaymentRequest | null> {
  if (!token) return null;
  const snap = await getDb()
    .collection(COLLECTIONS.paymentRequests)
    .where('token', '==', token)
    .limit(1)
    .get();

  if (!snap.empty) {
    return snap.docs[0].data() as PaymentRequest;
  }

  const unsealed = unsealPaymentToken(token);
  if (unsealed) {
    const byId = await getPaymentRequestById(unsealed.id);
    return byId || unsealed;
  }
  return null;
}

export async function savePaymentRequest(pr: PaymentRequest): Promise<void> {
  await getDb().collection(COLLECTIONS.paymentRequests).doc(pr.id).set(pr);
}

export async function deletePaymentRequestById(id: string): Promise<void> {
  await getDb().collection(COLLECTIONS.paymentRequests).doc(id).delete();
}

export async function allocateNextPaymentRequestId(): Promise<string> {
  const db = getDb();
  const year = new Date().getFullYear();
  const counterRef = db.collection(COLLECTIONS.counters).doc('paymentRequests');
  const existingSnap = await db.collection(COLLECTIONS.paymentRequests).get();

  const existingMax = existingSnap.docs.reduce((max, doc) => {
    const m = doc.id.match(/^PR-\d{4}-(\d+)$/);
    const n = m ? parseInt(m[1], 10) : 0;
    return n > max ? n : max;
  }, 0);

  const nextSeq = await db.runTransaction(async (tx) => {
    const snap = await tx.get(counterRef);
    const current = snap.exists ? Number(snap.data()?.seq || 0) : 0;
    const base = Math.max(current, existingMax);
    const next = base + 1;
    tx.set(counterRef, { seq: next, year, updatedAt: new Date().toISOString() });
    return next;
  });

  return `PR-${year}-${String(nextSeq).padStart(4, '0')}`;
}

// ---------------------------------------------------------------------------
// 7. Admins (admins/{uid})
// ---------------------------------------------------------------------------
export async function listAdmins(): Promise<AdminUser[]> {
  const snap = await getDb().collection(COLLECTIONS.admins).get();
  return snap.docs.map((d) => d.data() as AdminUser);
}

export async function getAdminByUid(uid: string): Promise<AdminUser | null> {
  if (!uid) return null;
  const snap = await getDb().collection(COLLECTIONS.admins).doc(uid).get();
  return snap.exists ? (snap.data() as AdminUser) : null;
}

export async function getAdminByEmail(email: string): Promise<AdminUser | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const all = await listAdmins();
  return all.find((u) => u.email.toLowerCase() === normalized) || null;
}

export async function saveAdmin(admin: AdminUser): Promise<void> {
  await getDb().collection(COLLECTIONS.admins).doc(admin.uid).set(admin);
}

export async function recordAdminLogin(uid: string, loginAt: string): Promise<void> {
  await getDb().collection(COLLECTIONS.admins).doc(uid).update({ lastLoginAt: loginAt });
}

export async function deleteAdmin(uid: string): Promise<void> {
  await getDb().collection(COLLECTIONS.admins).doc(uid).delete();
}

// ---------------------------------------------------------------------------
// 8. Inquiries (inquiries/{id})
// ---------------------------------------------------------------------------
export async function listInquiriesDocs(): Promise<ContactRequest[]> {
  const snap = await getDb().collection(COLLECTIONS.inquiries).get();
  return snap.docs
    .map((d) => d.data() as ContactRequest)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function getInquiryDoc(id: string): Promise<ContactRequest | null> {
  if (!id) return null;
  const snap = await getDb().collection(COLLECTIONS.inquiries).doc(id).get();
  return snap.exists ? (snap.data() as ContactRequest) : null;
}

export async function saveInquiryDoc(inq: ContactRequest): Promise<void> {
  await getDb().collection(COLLECTIONS.inquiries).doc(inq.id).set(inq);
}

// ---------------------------------------------------------------------------
// 9. Audit Logs (auditLogs/{id})
// ---------------------------------------------------------------------------
export async function listAuditLogs(limitCount = 200): Promise<AuditLogEntry[]> {
  const snap = await getDb()
    .collection(COLLECTIONS.auditLogs)
    .orderBy('createdAt', 'desc')
    .limit(limitCount)
    .get();
  return snap.docs.map((d) => d.data() as AuditLogEntry);
}

export async function appendAuditLog(
  entry: Omit<AuditLogEntry, 'id'> & { id?: string }
): Promise<void> {
  const id =
    entry.id || `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await getDb()
    .collection(COLLECTIONS.auditLogs)
    .doc(id)
    .set({ ...entry, id });
}

// ---------------------------------------------------------------------------
// 10. Media Assets (media/{id})
// ---------------------------------------------------------------------------
export async function listMediaAssets(): Promise<MediaAsset[]> {
  const snap = await getDb().collection(COLLECTIONS.media).get();
  return snap.docs
    .map((d) => d.data() as MediaAsset)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function getMediaAssetById(id: string): Promise<MediaAsset | null> {
  if (!id) return null;
  const snap = await getDb().collection(COLLECTIONS.media).doc(id).get();
  return snap.exists ? (snap.data() as MediaAsset) : null;
}

export async function saveMediaAsset(asset: MediaAsset): Promise<void> {
  await getDb().collection(COLLECTIONS.media).doc(asset.id).set(asset);
}

export async function deleteMediaAssetById(id: string): Promise<void> {
  await getDb().collection(COLLECTIONS.media).doc(id).delete();
}

// ---------------------------------------------------------------------------
// 11. Outbox Jobs (outboxJobs/{id})
// ---------------------------------------------------------------------------
export async function listOutboxJobs(): Promise<OutboxJob[]> {
  const snap = await getDb().collection(COLLECTIONS.outboxJobs).get();
  return snap.docs.map((d) => d.data() as OutboxJob);
}

export async function saveOutboxJob(job: OutboxJob): Promise<void> {
  await getDb().collection(COLLECTIONS.outboxJobs).doc(job.id).set(job);
}
