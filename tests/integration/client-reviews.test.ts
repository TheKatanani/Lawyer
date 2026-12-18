import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, PUT } from '@/app/api/admin/settings/route';
import { seedFirestore } from '@/server/db/seed';
import { getSiteSettings, saveAdmin } from '@/server/db/dal';
import { encodeSessionPayload, SESSION_COOKIE_NAME } from '@/server/auth/session';

const admin = ['reviews-admin', 'review-admin@example.test', 'admin'] as const;
const editor = ['reviews-editor', 'review-editor@example.test', 'editor'] as const;
const example = { quoteAr: 'نص اختبار محلي', quoteEn: 'Local test text', approved: false };
function req(method: 'GET' | 'PUT', account?: readonly [string, string, string], body?: object) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (account) headers.Cookie = `${SESSION_COOKIE_NAME}=${encodeSessionPayload(...account)}`;
  return new NextRequest('http://localhost/api/admin/settings', {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe('client review settings on the Firestore emulator', () => {
  beforeEach(async () => {
    await seedFirestore();
    for (const [uid, email, role] of [admin, editor]) await saveAdmin({
      uid, email, role, displayName: 'Isolated review QA', mfaEnrolled: false,
      isActive: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
  });

  it('persists draft, approved, and removed states for an authorized admin', async () => {
    const headline = (await getSiteSettings()).heroHeadlineAr;
    for (const homeClientReviews of [[example], [{ ...example, approved: true }], []]) {
      expect((await PUT(req('PUT', admin, { homeClientReviews }))).status).toBe(200);
      const saved = await (await GET(req('GET', admin))).json();
      expect(saved.settings.homeClientReviews).toEqual(homeClientReviews);
      expect(saved.settings.heroHeadlineAr).toBe(headline);
    }
  });

  it('rejects incomplete approvals, too many rows and forbidden writers', async () => {
    expect((await PUT(req('PUT', admin, { homeClientReviews: [{ ...example, quoteEn: '', approved: true }] }))).status).toBe(400);
    expect((await PUT(req('PUT', admin, { homeClientReviews: Array(4).fill(example) }))).status).toBe(400);
    expect((await PUT(req('PUT', editor, { homeClientReviews: [] }))).status).toBe(403);
    expect((await PUT(req('PUT', undefined, { homeClientReviews: [] }))).status).toBe(401);
    const editorRead = await (await GET(req('GET', editor))).json();
    expect(editorRead.settings).not.toHaveProperty('homeClientReviews');
  });
});
