import 'server-only';
import crypto from 'crypto';
import type { NextRequest } from 'next/server';
import { getServerSigningSecret } from '@/server/auth/secret';
import { getSessionUser } from '@/server/auth/session';
import type { ConsultationRequest, Role } from '@/server/types';

export const CONSULTATION_RECOVERY_TTL_MS = 24 * 60 * 60 * 1000;
const TOKEN_PREFIX = 'crt1';
const ALLOWED_ADMIN_ROLES = new Set<Role>(['super_admin', 'admin', 'inquiry_manager']);

interface ConsultationRecoveryPayload {
  v: 1;
  scope: 'consultation_recovery';
  id: string;
  ref: string;
  iat: number;
  exp: number;
}

export interface VerifiedRecoveryToken {
  consultationId: string;
  reference: string;
  exp: number;
}

export type ConsultationAccessResult =
  | {
      authorized: true;
      via: 'admin' | 'recovery_token';
      reference?: string;
    }
  | {
      authorized: false;
      status: 401 | 403;
      error: string;
    };

function signPayload(encodedPayload: string): string {
  return crypto
    .createHmac('sha256', getServerSigningSecret())
    .update(`crt:${encodedPayload}`)
    .digest('base64url');
}

/**
 * Mints a scoped, expiring HMAC-SHA256 recovery token bound to a single consultation ID & reference.
 */
export function createConsultationRecoveryToken(input: {
  consultationId: string;
  reference: string;
  ttlMs?: number;
  nowMs?: number;
}): string {
  const now = typeof input.nowMs === 'number' ? input.nowMs : Date.now();
  const ttl = typeof input.ttlMs === 'number' && input.ttlMs > 0 ? input.ttlMs : CONSULTATION_RECOVERY_TTL_MS;
  const payload: ConsultationRecoveryPayload = {
    v: 1,
    scope: 'consultation_recovery',
    id: input.consultationId,
    ref: input.reference,
    iat: now,
    exp: now + ttl,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(encoded);
  return `${TOKEN_PREFIX}.${encoded}.${sig}`;
}

export function verifyConsultationRecoveryToken(
  token: string,
  expectedConsultationId: string,
  nowMs = Date.now()
): VerifiedRecoveryToken | null {
  try {
    if (!token || !expectedConsultationId) return null;
    const parts = token.trim().split('.');
    if (parts.length !== 3) return null;
    const [prefix, encoded, sig] = parts;
    if (prefix !== TOKEN_PREFIX || !encoded || !sig) return null;

    const expectedSig = signPayload(encoded);
    const actualBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (actualBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) return null;

    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as ConsultationRecoveryPayload;
    if (
      parsed?.v !== 1 ||
      parsed?.scope !== 'consultation_recovery' ||
      typeof parsed.id !== 'string' ||
      parsed.id !== expectedConsultationId ||
      typeof parsed.ref !== 'string' ||
      parsed.ref.length === 0 ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp) ||
      nowMs >= parsed.exp
    ) {
      return null;
    }

    return {
      consultationId: parsed.id,
      reference: parsed.ref,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function extractRecoveryTokenFromRequest(
  req: NextRequest,
  bodyToken?: unknown
): string {
  const headerToken = req.headers.get('x-recovery-token')?.trim();
  if (headerToken) return headerToken;

  const authHeader = req.headers.get('authorization')?.trim();
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }

  if (typeof bodyToken === 'string' && bodyToken.trim()) {
    return bodyToken.trim();
  }

  try {
    const urlToken = new URL(req.url).searchParams.get('rt')?.trim();
    if (urlToken) return urlToken;
  } catch {
    // Ignore malformed URL
  }

  return '';
}

/**
 * Authorizes access to a consultation payment flow BEFORE any DB status read,
 * Moyasar lookup, write, or receipt response.
 */
export async function authorizeConsultationAccess(
  req: NextRequest,
  consultationId: string,
  bodyToken?: unknown
): Promise<ConsultationAccessResult> {
  if (!consultationId || typeof consultationId !== 'string' || !consultationId.trim()) {
    return {
      authorized: false,
      status: 401,
      error: 'Authorization required.',
    };
  }

  try {
    const user = await getSessionUser(req);
    if (user && ALLOWED_ADMIN_ROLES.has(user.role)) {
      return { authorized: true, via: 'admin' };
    }
  } catch {
    // Fall through to recovery token verification
  }

  const rawToken = extractRecoveryTokenFromRequest(req, bodyToken);
  if (!rawToken) {
    return {
      authorized: false,
      status: 401,
      error: 'Authorization required to access consultation payment status.',
    };
  }

  const verified = verifyConsultationRecoveryToken(rawToken, consultationId);
  if (!verified) {
    return {
      authorized: false,
      status: 403,
      error: 'Invalid or expired payment recovery token.',
    };
  }

  return {
    authorized: true,
    via: 'recovery_token',
    reference: verified.reference,
  };
}

export function isConsultationTokenBoundToRecord(
  auth: Extract<ConsultationAccessResult, { authorized: true }>,
  consultation: Pick<ConsultationRequest, 'id' | 'reference'>
): boolean {
  if (auth.via === 'admin') return true;
  return Boolean(auth.reference && auth.reference === consultation.reference);
}
