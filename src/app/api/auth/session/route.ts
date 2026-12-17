import { NextRequest, NextResponse } from 'next/server';
import { appendAuditLog, getAdminByEmail, recordAdminLogin } from '@/server/db/dal';
import { encodeSessionPayload, isKnownAdminRole, SESSION_COOKIE_NAME } from '@/server/auth/session';
import { verifyPassword } from '@/server/auth/password';
import { getServerSigningSecret } from '@/server/auth/secret';
import { getClientIp, checkRateLimit } from '@/server/security/rate-limit';

const GENERIC_LOGIN_ERROR =
  'بيانات الدخول غير صحيحة. يرجى التحقق من البريد الإلكتروني وكلمة المرور.';

async function verifyFirebaseIdToken(idToken: string, expectedEmail: string): Promise<boolean> {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim();
  if (!apiKey || !idToken) return false;
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return false;
    const data = await res.json();
    const user = Array.isArray(data?.users) ? data.users[0] : null;
    if (!user?.email) return false;
    return String(user.email).trim().toLowerCase() === expectedEmail && user.emailVerified === true && !user.disabled;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  try {
    // Never fall back to a default or predictable secret.
    try { getServerSigningSecret(); } catch {
      return NextResponse.json({ error: 'Admin sign-in is unavailable.' }, { status: 503 });
    }
    const { email, password, idToken } = await req.json().catch(() => ({}));

    if (typeof email !== 'string' || !email.includes('@')) {
      return NextResponse.json({ error: GENERIC_LOGIN_ERROR }, { status: 401 });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const clientIp = getClientIp(req);

    const ipRate = checkRateLimit(`login:ip:${clientIp}`, 10, 900);
    const emailRate = checkRateLimit(`login:email:${normalizedEmail}`, 5, 900);

    if (!ipRate.allowed || !emailRate.allowed) {
      return NextResponse.json(
        { error: 'تم تجاوز الحد المسموح من محاولات الدخول. يرجى الانتظار 15 دقيقة قبل المحاولة مجدداً.' },
        { status: 429 }
      );
    }

    // Identity verification never creates an administrator or grants a role.
    const matchedUser = await getAdminByEmail(normalizedEmail);

    if (!matchedUser) {
      await appendAuditLog({
        actorUid: 'anonymous',
        actorEmail: normalizedEmail,
        action: 'ADMIN_LOGIN_FAILED_UNKNOWN_USER',
        targetType: 'adminUser',
        targetId: normalizedEmail,
        details: { ip: clientIp },
        createdAt: new Date().toISOString(),
      });
      return NextResponse.json({ error: GENERIC_LOGIN_ERROR }, { status: 401 });
    }

    if (!matchedUser.isActive || !isKnownAdminRole(matchedUser.role)) {
      await appendAuditLog({
        actorUid: matchedUser.uid,
        actorEmail: matchedUser.email,
        action: 'ADMIN_LOGIN_FAILED_INACTIVE',
        targetType: 'adminUser',
        targetId: matchedUser.uid,
        details: { ip: clientIp },
        createdAt: new Date().toISOString(),
      });
      return NextResponse.json({ error: GENERIC_LOGIN_ERROR }, { status: 401 });
    }

    const isVerifiedFirebaseToken = typeof idToken === 'string' &&
      await verifyFirebaseIdToken(idToken, normalizedEmail);
    if (!isVerifiedFirebaseToken) {
      const isValidPassword = typeof password === 'string' &&
        Boolean(matchedUser.passwordHash) && verifyPassword(password, matchedUser.passwordHash!);

      if (!isValidPassword) {
        await appendAuditLog({
          actorUid: matchedUser.uid,
          actorEmail: matchedUser.email,
          action: 'ADMIN_LOGIN_FAILED_INVALID_PASSWORD',
          targetType: 'adminUser',
          targetId: matchedUser.uid,
          details: { ip: clientIp },
          createdAt: new Date().toISOString(),
        });
        return NextResponse.json({ error: GENERIC_LOGIN_ERROR }, { status: 401 });
      }
    }

    const loginAt = new Date().toISOString();
    await recordAdminLogin(matchedUser.uid, loginAt);
    const sessionToken = encodeSessionPayload(
      matchedUser.uid,
      matchedUser.email,
      matchedUser.role,
      matchedUser.displayName
    );
    await appendAuditLog({
      actorUid: matchedUser.uid,
      actorEmail: matchedUser.email,
      action: 'ADMIN_SESSION_CREATED',
      targetType: 'adminUser',
      targetId: matchedUser.uid,
      details: { role: matchedUser.role, viaFirebase: isVerifiedFirebaseToken },
      createdAt: loginAt,
    });

    const response = NextResponse.json({
      success: true,
      user: {
        uid: matchedUser.uid,
        email: matchedUser.email,
        displayName: matchedUser.displayName,
        role: matchedUser.role,
      },
    });
    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 8 * 60 * 60,
    });
    return response;
  } catch {
    return NextResponse.json({ error: 'Admin sign-in is unavailable.' }, { status: 500 });
  }
}
