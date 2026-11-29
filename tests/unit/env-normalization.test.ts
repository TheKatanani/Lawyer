import crypto from 'crypto';
import { describe, it, expect, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  normalizePrivateKey,
  assertValidPrivateKey,
  FirestoreConfigurationError,
  getErrorHttpStatus,
} from '@/server/db/firestore';
import { POST as handleSessionPost } from '@/app/api/auth/session/route';
import { getSiteUrl } from '@/lib/seo';
import handleSitemap from '@/app/sitemap';

function generateTestPkcs8Pem(): string {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return String(privateKey);
}

describe('Environment normalization helpers', () => {
  const envBackup = { ...process.env };

  afterEach(() => {
    process.env = { ...envBackup };
  });

  it('normalizes escaped \\n, real newlines, \\\\n, quotes, JSON line prefix, trailing comma, and space-collapsed PEMs', () => {
    const validPem = generateTestPkcs8Pem();

    // 0. Real multi-line PEM with actual newlines (and CRLF)
    expect(() => crypto.createPrivateKey(normalizePrivateKey(validPem))).not.toThrow();
    expect(() =>
      crypto.createPrivateKey(normalizePrivateKey(validPem.replace(/\n/g, '\r\n')))
    ).not.toThrow();

    // 1. Standard .env style with escaped \n and outer quotes
    const envStyle = `"${validPem.replace(/\n/g, '\\n')}"`;
    expect(() => crypto.createPrivateKey(normalizePrivateKey(envStyle))).not.toThrow();

    // 2. Double-escaped \\n (common when pasted via UI/JSON escaping)
    const doubleEscaped = validPem.replace(/\n/g, '\\\\n');
    expect(() => crypto.createPrivateKey(normalizePrivateKey(doubleEscaped))).not.toThrow();

    // 3. Full JSON line copy-paste (`"private_key": "...",`)
    const jsonLine = `"private_key": "${validPem.replace(/\n/g, '\\n')}",`;
    expect(() => crypto.createPrivateKey(normalizePrivateKey(jsonLine))).not.toThrow();

    // 4. Single-line space-collapsed PEM (browser input flattening newlines to spaces)
    const spaceCollapsed = validPem.replace(/\n+/g, ' ').trim();
    expect(() => crypto.createPrivateKey(normalizePrivateKey(spaceCollapsed))).not.toThrow();

    // 5. Raw single-quoted string
    const singleQuoted = `'${validPem.replace(/\n/g, '\\n')}'`;
    expect(() => crypto.createPrivateKey(normalizePrivateKey(singleQuoted))).not.toThrow();

    // 6. Headerless PKCS#8 base64 body (BEGIN/END omitted) or stray escape boundary characters
    const headerless = validPem
      .replace('-----BEGIN PRIVATE KEY-----', '')
      .replace('-----END PRIVATE KEY-----', '')
      .trim();
    expect(() => crypto.createPrivateKey(normalizePrivateKey(headerless))).not.toThrow();
    expect(() => crypto.createPrivateKey(normalizePrivateKey(`n${headerless}\\`))).not.toThrow();

    // 7. Malformed/short key throws safe structural diagnostic without leaking secrets
    expect(() => assertValidPrivateKey('e9a9f688b222443ef0cc3018adc7cdfe435a536d')).toThrow(
      /len=40, .*hasBegin=false, hasEnd=false/
    );
  });

  it('ignores localhost NEXT_PUBLIC_SITE_URL and NEXT_PUBLIC_APP_ORIGIN on Vercel deployments', () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'lawyer-eight-pi.vercel.app';
    process.env.NEXT_PUBLIC_SITE_URL = 'http://localhost:3000';
    process.env.NEXT_PUBLIC_APP_ORIGIN = 'http://localhost:3000';

    expect(getSiteUrl()).toBe('https://lawyer-eight-pi.vercel.app');

    // Explicit non-localhost site URL still takes precedence on Vercel
    process.env.NEXT_PUBLIC_SITE_URL = 'https://www.riyadhalzahrani.com/';
    expect(getSiteUrl()).toBe('https://www.riyadhalzahrani.com');
  });

  it('uses NEXT_PUBLIC_SITE_URL for sitemap.xml and never emits localhost:3000', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://lawyer-eight-pi.vercel.app';
    const entries = await handleSitemap();
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.url.startsWith('https://lawyer-eight-pi.vercel.app/'))).toBe(true);

    // Even if NEXT_PUBLIC_SITE_URL is accidentally localhost:3000, sitemap rejects localhost
    process.env.NEXT_PUBLIC_SITE_URL = 'http://localhost:3000';
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL;
    const safeEntries = await handleSitemap();
    expect(safeEntries.every((e) => !e.url.includes('localhost:3000'))).toBe(true);
  });

  it('returns clear 503 configuration error instead of 500 when FIREBASE_PRIVATE_KEY is malformed', async () => {
    delete process.env.FIRESTORE_EMULATOR_HOST;
    process.env.FIREBASE_CLIENT_EMAIL = 'firebase-adminsdk-fbsvc@lawyer-ad052.iam.gserviceaccount.com';
    process.env.FIREBASE_PRIVATE_KEY = 'not-a-valid-key';

    expect(() => assertValidPrivateKey('not-a-valid-key')).toThrow(FirestoreConfigurationError);
    expect(getErrorHttpStatus(new FirestoreConfigurationError('bad key'))).toBe(503);

    const req = new NextRequest('http://localhost:3000/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.99.99.1' },
      body: JSON.stringify({ email: 'admin@rma-law.sa', password: 'test' }),
    });
    const res = await handleSessionPost(req);
    const body = await res.json();
    expect(res.status).toBe(503);
    expect(body.error).toContain('Invalid FIREBASE_PRIVATE_KEY');
  });
});
