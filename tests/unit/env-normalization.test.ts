import crypto from 'crypto';
import { describe, it, expect, afterEach } from 'vitest';
import { normalizePrivateKey, assertValidPrivateKey } from '@/server/db/firestore';
import { getSiteUrl } from '@/lib/seo';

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

  it('normalizes escaped \\n, \\\\n, quotes, JSON line prefix, trailing comma, and space-collapsed PEMs', () => {
    const validPem = generateTestPkcs8Pem();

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
});
