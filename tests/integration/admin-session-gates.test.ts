import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as login } from '@/app/api/auth/session/route';
import { GET as readSettings } from '@/app/api/admin/settings/route';
import { deleteAdmin, getAdminByEmail, saveAdmin } from '@/server/db/dal';
import { seedFirestore } from '@/server/db/seed';
import { hashPassword } from '@/server/auth/password';
import { SESSION_COOKIE_NAME } from '@/server/auth/session';

const loginPassword = 'Local-only-QA-password-A17!';
const mkRequest = (email: string, password?: string, idToken?: string) =>
  new NextRequest('http://localhost/api/auth/session', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, idToken }),
  });

const mkAdmin = (uid: string, email: string, options: { active?: boolean; password?: boolean } = {}) =>
  saveAdmin({
    uid, email, role: 'admin', displayName: 'Local QA', mfaEnrolled: false,
    isActive: options.active ?? true,
    ...(options.password ? { passwordHash: hashPassword(loginPassword) } : {}),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });

function settingsRequest(cookie: string) {
  return new NextRequest('http://localhost/api/admin/settings', { headers: { Cookie: cookie } });
}

describe('fail-closed admin authentication using isolated Firestore', () => {
  beforeEach(async () => { await seedFirestore(); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('lets an existing configured administrator sign in and read settings, then denies a revoked account', async () => {
    const email = 'authorized.qa@example.test';
    await mkAdmin('authorized-qa', email, { password: true });
    const response = await login(mkRequest(email, loginPassword));
    expect(response.status).toBe(200);
    const cookie = response.cookies.get(SESSION_COOKIE_NAME);
    expect(cookie?.httpOnly).toBe(true);
    const req = settingsRequest(`${SESSION_COOKIE_NAME}=${cookie!.value}`);
    expect((await readSettings(req)).status).toBe(200);
    await deleteAdmin('authorized-qa');
    expect((await readSettings(req)).status).toBe(401);
    expect(await getAdminByEmail(email)).toBeNull();
  });

  it('denies inactive and unconfigured account records', async () => {
    await mkAdmin('inactive-qa', 'inactive.qa@example.test', { active: false, password: true });
    await mkAdmin('unconfigured-qa', 'unconfigured.qa@example.test');
    expect((await login(mkRequest('inactive.qa@example.test', loginPassword))).status).toBe(401);
    expect((await login(mkRequest('unconfigured.qa@example.test', loginPassword))).status).toBe(401);
  });

  it('accepts only a verified Firebase email on an existing enabled account', async () => {
    const email = 'verified.qa@example.test';
    await mkAdmin('verified-qa', email);
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'local-test-placeholder');
    const lookup = (emailVerified: boolean) => Response.json({ users: [{ email, emailVerified }] });
    const mockLookup = vi.fn().mockImplementationOnce(async () => lookup(false))
      .mockImplementationOnce(async () => lookup(true));
    vi.stubGlobal('fetch', mockLookup);
    expect((await login(mkRequest(email, undefined, 'local-fixture'))).status).toBe(401);
    const response = await login(mkRequest(email, undefined, 'local-fixture'));
    expect(response.status).toBe(200);
    expect(response.cookies.get(SESSION_COOKIE_NAME)).toBeDefined();
  });

  it('does not provision a site role on sign-in by an unrelated verified identity', async () => {
    const email = 'uninvited.qa@example.test';
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'local-test-placeholder');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ users: [{ email, emailVerified: true }] })));
    const response = await login(mkRequest(email, undefined, 'local-fixture'));
    expect(response.status).toBe(401);
    expect(response.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(await getAdminByEmail(email)).toBeNull();
  });

  it('refuses to issue a session when signing secret setup is absent', async () => {
    for (const key of ['SESSION_SECRET', 'ADMIN_SESSION_SECRET', 'JWT_SECRET']) vi.stubEnv(key, '');
    const response = await login(mkRequest('unconfigured.qa@example.test', loginPassword));
    expect(response.status).toBe(503);
    expect(response.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
  });
});
