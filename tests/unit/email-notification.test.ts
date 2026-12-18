import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  buildSubmissionEmail,
  buildSubmissionEmailHtml,
  isEmailNotificationConfigured,
  getNotificationRecipient,
  sendSubmissionEmail,
  type SubmissionEmailInput,
} from '@/server/notifications/email';

const ENV_KEYS = [
  'RESEND_API_KEY',
  'NOTIFY_EMAIL_TO',
  'NOTIFY_EMAIL_FROM',
  'NEXT_PUBLIC_SITE_URL',
  'VERCEL_PROJECT_PRODUCTION_URL',
] as const;

const baseInput: SubmissionEmailInput = {
  kind: 'inquiry',
  reference: 'RMA-2026-12345',
  name: 'سارة العتيبي',
  phone: '+966501234567',
  email: 'sara@example.com',
  service: 'family-law',
  locale: 'ar',
  message: 'أحتاج استشارة بخصوص قضية أسرية عاجلة.',
  receivedAt: '2026-12-18T16:20:00.000Z',
};

let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('submission email notification', () => {
  it('stays disabled when no provider key is configured', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect(isEmailNotificationConfigured()).toBe(false);
    await expect(sendSubmissionEmail(baseInput)).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('includes an html body alongside the plain text one', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);

    await sendSubmissionEmail(baseInput);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.text).toContain('RMA-2026-12345');
    expect(body.html).toContain('<!DOCTYPE html>');
    expect(body.html).toContain('/admin/inquiries');
  });

  it('sends one message to the default recipient when a key is present', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);

    expect(isEmailNotificationConfigured()).toBe(true);
    await expect(sendSubmissionEmail(baseInput)).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    const body = JSON.parse(init.body);
    expect(body.to).toEqual(['thekatanani@gmail.com']);
    expect(body.from).toContain('onboarding@resend.dev');
    expect(body.subject).toContain('RMA-2026-12345');
    expect(body.text).toContain('+966501234567');
    expect(body.text).toContain('/admin/inquiries');
    expect(body.reply_to).toBe('sara@example.com');
  });

  it('honours the recipient and sender overrides', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    process.env.NOTIFY_EMAIL_TO = 'office@riyadhalzahrani.com';
    process.env.NOTIFY_EMAIL_FROM = 'Notifications <notifications@riyadhalzahrani.com>';
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);

    expect(getNotificationRecipient()).toBe('office@riyadhalzahrani.com');
    await sendSubmissionEmail(baseInput);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.to).toEqual(['office@riyadhalzahrani.com']);
    expect(body.from).toBe('Notifications <notifications@riyadhalzahrani.com>');
  });

  it('never throws when the provider rejects the message', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 422 }));

    await expect(sendSubmissionEmail(baseInput)).resolves.toBe(false);
    expect(errorSpy).toHaveBeenCalledWith('[EMAIL_NOTIFICATION_REJECTED]', {
      status: 422,
      reference: baseInput.reference,
    });
  });

  it('never throws when the network fails', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('socket hang up')));

    await expect(sendSubmissionEmail(baseInput)).resolves.toBe(false);
    expect(errorSpy).toHaveBeenCalledWith('[EMAIL_NOTIFICATION_ERROR]', {
      reference: baseInput.reference,
      reason: 'Error',
    });
  });
});

describe('submission email content', () => {
  it('points consultation notifications at the consultations dashboard', () => {
    const content = buildSubmissionEmail({
      ...baseInput,
      kind: 'consultation',
      reference: 'CR-2026-00042',
      email: undefined,
      message: undefined,
    });

    expect(content.subject).toBe('New consultation request: CR-2026-00042 - سارة العتيبي');
    expect(content.text).toContain('/admin/consultations');
    expect(content.replyTo).toBeUndefined();
  });

  it('falls back to the production alias for the dashboard link', () => {
    const content = buildSubmissionEmail(baseInput);
    expect(content.text).toContain('https://lawyer-eight-pi.vercel.app/admin/inquiries');
  });

  it('prefers the configured public site URL', () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://www.riyadhalzahrani.com/';
    const content = buildSubmissionEmail(baseInput);
    expect(content.text).toContain('https://www.riyadhalzahrani.com/admin/inquiries');
  });

  it('ignores a localhost site URL so the dashboard link is usable', () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'http://localhost:3000';
    const content = buildSubmissionEmail(baseInput);
    expect(content.text).not.toContain('localhost');
    expect(content.text).toContain('https://lawyer-eight-pi.vercel.app/admin/inquiries');
  });

  it('truncates long messages so the email stays readable', () => {
    const content = buildSubmissionEmail({ ...baseInput, message: 'x'.repeat(900) });
    expect(content.text).toContain('...');
    expect(content.text.length).toBeLessThan(900);
  });
});

describe('submission email html template', () => {
  it('renders right to left for Arabic and left to right for English', () => {
    const ar = buildSubmissionEmailHtml(baseInput);
    const en = buildSubmissionEmailHtml({ ...baseInput, locale: 'en', name: 'Sara', message: 'Hello' });
    expect(ar).toContain('dir="rtl"');
    expect(ar).toContain('طلب جديد من الموقع');
    expect(en).toContain('dir="ltr"');
    expect(en).toContain('New website submission');
  });

  it('shows the firm identity, the fields and the dashboard button', () => {
    const html = buildSubmissionEmailHtml(baseInput);
    expect(html).toContain('#17241F');
    expect(html).toContain('#A28248');
    expect(html).toContain('RMA-2026-12345');
    expect(html).toContain('+966501234567');
    expect(html).toContain('فتح الطلب في لوحة التحكم');
    expect(html).toContain('https://lawyer-eight-pi.vercel.app/admin/inquiries');
  });

  it('escapes visitor content so it cannot inject markup into the email', () => {
    const html = buildSubmissionEmailHtml({
      ...baseInput,
      name: '<script>alert(1)</script>',
      message: 'a & b <img src=x onerror=alert(1)>',
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&amp;');
    expect(html).not.toContain('<img src=x');
  });

  it('omits the message card when there is no message', () => {
    const html = buildSubmissionEmailHtml({ ...baseInput, message: undefined });
    expect(html).not.toContain('border-left:3px solid');
    expect(html).not.toContain('border-right:3px solid');
  });
});
