import crypto from 'crypto';
import { App, cert, getApps, initializeApp } from 'firebase-admin/app';
import { Firestore, getFirestore } from 'firebase-admin/firestore';

if (typeof window !== 'undefined') {
  throw new Error('src/server/db/firestore.ts is server-only and cannot be used in browser code.');
}

export const COLLECTIONS = {
  siteSettings: 'siteSettings',
  services: 'services',
  teamMembers: 'teamMembers',
  articles: 'articles',
  consultations: 'consultations',
  paymentRequests: 'paymentRequests',
  admins: 'admins',
  inquiries: 'inquiries',
  auditLogs: 'auditLogs',
  media: 'media',
  outboxJobs: 'outboxJobs',
  counters: 'counters',
} as const;

export const SITE_SETTINGS_DOC_ID = 'global';

const ADMIN_APP_NAME = 'rma-legal-admin';

interface ServiceAccountPayload {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface FirestoreConfigStatus {
  configured: boolean;
  mode: 'emulator' | 'cloud' | 'unconfigured';
  projectId: string;
  emulatorHost?: string;
}

export class FirestoreConfigurationError extends Error {
  statusCode = 503;
  code = 'FIREBASE_CONFIG_ERROR';

  constructor(message: string) {
    super(message);
    this.name = 'FirestoreConfigurationError';
  }
}

export function isFirestoreConfigurationError(err: unknown): err is FirestoreConfigurationError {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof FirestoreConfigurationError) return true;
  const e = err as { name?: string; code?: string; message?: string };
  if (e.name === 'FirestoreConfigurationError' || e.code === 'FIREBASE_CONFIG_ERROR') return true;
  if (e.code === 'app/invalid-credential') return true;
  const msg = String(e.message || '');
  return (
    msg.includes('Failed to parse private key') ||
    msg.includes('Invalid FIREBASE_PRIVATE_KEY') ||
    msg.includes('Firestore Admin credentials are missing')
  );
}

export function getErrorHttpStatus(err: unknown, fallback = 500): number {
  if (isFirestoreConfigurationError(err)) return 503;
  const code = Number((err as { statusCode?: unknown })?.statusCode);
  return Number.isInteger(code) && code >= 400 && code < 600 ? code : fallback;
}

export interface FirestorePingResult {
  ok: boolean;
  mode: 'emulator' | 'cloud' | 'unconfigured';
  projectId: string;
  latencyMs: number;
  seededSettings: boolean;
  error?: string;
}

export function resolveProjectId(): string {
  return (
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    'lawyer-ad052'
  );
}

export function normalizePrivateKey(rawInput: string): string {
  let s = rawInput.trim();
  // Handle accidental copy-paste of JSON property line (`"private_key": "...",`) or env assignment
  s = s
    .replace(/^["']?(?:private_key|privateKey|FIREBASE_PRIVATE_KEY)["']?\s*[:=]\s*/i, '')
    .trim();
  s = s.replace(/,+$/, '').trim();

  // Unwrap surrounding quotes or JSON-escaped string literals
  for (let i = 0; i < 3; i++) {
    if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
      try {
        const parsed = JSON.parse(s);
        if (typeof parsed === 'string') {
          s = parsed.trim();
          continue;
        }
      } catch {
        s = s.slice(1, -1).trim();
        continue;
      }
    }
    if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
      s = s.slice(1, -1).trim();
      continue;
    }
    break;
  }

  // Convert literal escaped newlines (including double-escaped \\n) and CRLF to LF
  s = s
    .replace(/\\\\r\\\\n/g, '\n')
    .replace(/\\\\n/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  // Reconstruct canonical OpenSSL 64-char wrapped PEM even if dashboard stripped line breaks to spaces
  const pemMatch = s.match(
    /-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----([\s\S]*?)-----END ([A-Z0-9 ]*PRIVATE KEY)-----/
  );
  if (pemMatch) {
    const label = pemMatch[1].trim();
    const endLabel = pemMatch[3].trim();
    const bodyClean = pemMatch[2].replace(/\s+/g, '');
    if (label === endLabel && bodyClean.length > 0) {
      const chunked = bodyClean.match(/.{1,64}/g)?.join('\n') || bodyClean;
      return `-----BEGIN ${label}-----\n${chunked}\n-----END ${label}-----\n`;
    }
  }

  // Recover headerless PKCS#8 base64 RSA body (e.g. if BEGIN/END headers were omitted during paste)
  const stripped = s.replace(/\s+/g, '');
  if (/^MII[A-Za-z0-9+/]{800,}={0,2}$/.test(stripped)) {
    const chunked = stripped.match(/.{1,64}/g)?.join('\n') || stripped;
    return `-----BEGIN PRIVATE KEY-----\n${chunked}\n-----END PRIVATE KEY-----\n`;
  }
  const embeddedBodyMatch = stripped.match(/MII[A-Za-z0-9+/]{1000,}={0,2}/);
  if (embeddedBodyMatch && embeddedBodyMatch[0].length >= 1500) {
    const body = embeddedBodyMatch[0];
    const chunked = body.match(/.{1,64}/g)?.join('\n') || body;
    return `-----BEGIN PRIVATE KEY-----\n${chunked}\n-----END PRIVATE KEY-----\n`;
  }

  return s;
}

export function assertValidPrivateKey(privateKey: string): void {
  const hasBegin = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(privateKey);
  const hasEnd = /-----END [A-Z0-9 ]*PRIVATE KEY-----/.test(privateKey);
  const compact = privateKey.replace(/\s+/g, '');
  const nonB64 = compact.replace(/[A-Za-z0-9+/=-]/g, '').length;
  if (!hasBegin || !hasEnd) {
    throw new FirestoreConfigurationError(
      `Invalid FIREBASE_PRIVATE_KEY format (len=${privateKey.length}, compactLen=${compact.length}, nonB64=${nonB64}, hasBegin=${hasBegin}, hasEnd=${hasEnd}). Paste the full "private_key" value from the Firebase service account JSON (literal \\n, real newlines, and surrounding quotes are supported).`
    );
  }
  try {
    crypto.createPrivateKey(privateKey);
  } catch (err: any) {
    throw new FirestoreConfigurationError(
      `Invalid FIREBASE_PRIVATE_KEY ASN.1/PEM (len=${privateKey.length}, compactLen=${compact.length}, reason=${err?.code || err?.message || 'parse_error'}).`
    );
  }
}

function parseServiceAccountFromEnv(): ServiceAccountPayload | null {
  const projectIdFallback = resolveProjectId();
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    let parsed: Record<string, any>;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new FirestoreConfigurationError('FIREBASE_SERVICE_ACCOUNT_JSON contains invalid JSON.');
    }
    const clientEmail = String(parsed.client_email || parsed.clientEmail || '').trim();
    const privateKey = normalizePrivateKey(String(parsed.private_key || parsed.privateKey || ''));
    const projectId = String(parsed.project_id || parsed.projectId || projectIdFallback).trim();
    if (!clientEmail || !privateKey) {
      throw new FirestoreConfigurationError(
        'FIREBASE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.'
      );
    }
    return { projectId, clientEmail, privateKey };
  }

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim().replace(/^["']|["']$/g, '');
  const rawKey = process.env.FIREBASE_PRIVATE_KEY?.trim();
  if (clientEmail && rawKey) {
    const privateKey = normalizePrivateKey(rawKey);
    return {
      projectId: projectIdFallback,
      clientEmail,
      privateKey,
    };
  }

  return null;
}

export function getFirestoreConfigStatus(): FirestoreConfigStatus {
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST?.trim();
  const projectId = resolveProjectId();

  if (emulatorHost) {
    return { configured: true, mode: 'emulator', projectId, emulatorHost };
  }

  try {
    const creds = parseServiceAccountFromEnv();
    if (creds) {
      return { configured: true, mode: 'cloud', projectId: creds.projectId };
    }
  } catch {
    return { configured: false, mode: 'unconfigured', projectId };
  }

  return { configured: false, mode: 'unconfigured', projectId };
}

let cachedDb: Firestore | null = null;
let cachedApp: App | null = null;
let cachedModeKey = '';

function getCurrentModeKey(): string {
  return [
    process.env.FIRESTORE_EMULATOR_HOST?.trim() || '',
    resolveProjectId(),
    process.env.FIREBASE_CLIENT_EMAIL?.trim() || '',
    Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()),
  ].join('|');
}

export function getAdminApp(): App {
  const modeKey = getCurrentModeKey();
  if (cachedApp && cachedModeKey === modeKey) {
    return cachedApp;
  }

  const existing = getApps().find((a) => a.name === ADMIN_APP_NAME);
  if (existing && cachedModeKey === modeKey) {
    cachedApp = existing;
    return existing;
  }

  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST?.trim();
  const projectId = resolveProjectId();

  let app: App;
  if (emulatorHost) {
    app = existing || initializeApp({ projectId }, ADMIN_APP_NAME);
  } else {
    const sa = parseServiceAccountFromEnv();
    if (!sa) {
      throw new FirestoreConfigurationError(
        'Firestore Admin credentials are missing. Configure FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT_JSON), or set FIRESTORE_EMULATOR_HOST.'
      );
    }
    assertValidPrivateKey(sa.privateKey);
    try {
      app =
        existing ||
        initializeApp(
          {
            credential: cert({
              projectId: sa.projectId,
              clientEmail: sa.clientEmail,
              privateKey: sa.privateKey,
            }),
            projectId: sa.projectId,
          },
          ADMIN_APP_NAME
        );
    } catch (err: any) {
      throw new FirestoreConfigurationError(
        err?.message || 'Failed to initialize Firebase Admin credential.'
      );
    }
  }

  cachedApp = app;
  cachedModeKey = modeKey;
  return app;
}

export function getDb(): Firestore {
  const modeKey = getCurrentModeKey();
  if (cachedDb && cachedModeKey === modeKey) {
    return cachedDb;
  }

  const app = getAdminApp();
  const db = getFirestore(app);
  try {
    db.settings({ ignoreUndefinedProperties: true });
  } catch {
    // db.settings() throws if already initialized on this instance — safe to ignore
  }
  cachedDb = db;
  return db;
}

export async function pingFirestore(): Promise<FirestorePingResult> {
  const status = getFirestoreConfigStatus();
  const startedAt = Date.now();

  if (!status.configured) {
    return {
      ok: false,
      mode: 'unconfigured',
      projectId: status.projectId,
      latencyMs: 0,
      seededSettings: false,
      error:
        'بيانات حساب الخدمة (FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY أو FIREBASE_SERVICE_ACCOUNT_JSON) غير مضافة في متغيرات البيئة.',
    };
  }

  try {
    const db = getDb();
    const snap = await db.collection(COLLECTIONS.siteSettings).doc(SITE_SETTINGS_DOC_ID).get();
    return {
      ok: true,
      mode: status.mode,
      projectId: status.projectId,
      latencyMs: Date.now() - startedAt,
      seededSettings: snap.exists,
    };
  } catch (err: any) {
    return {
      ok: false,
      mode: status.mode,
      projectId: status.projectId,
      latencyMs: Date.now() - startedAt,
      seededSettings: false,
      error: err?.message || 'Firestore connection failed',
    };
  }
}
