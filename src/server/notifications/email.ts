import 'server-only';

/**
 * Operational email notifications for new website submissions.
 *
 * Delivery is optional by design: when no provider key is configured this
 * module does nothing, so the site keeps working and every submission still
 * lands in the admin inbox. A provider failure is logged and swallowed so it
 * can never fail or delay the visitor's request.
 */

const PROVIDER_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_RECIPIENT = 'thekatanani@gmail.com';
const DEFAULT_SENDER = 'RMA Legal Website <onboarding@resend.dev>';
const REQUEST_TIMEOUT_MS = 3000;

export interface SubmissionEmailInput {
  kind: 'inquiry' | 'consultation';
  reference: string;
  name: string;
  phone: string;
  email?: string;
  service?: string;
  locale: 'ar' | 'en';
  message?: string;
  receivedAt: string;
}

export interface SubmissionEmailContent {
  subject: string;
  text: string;
  replyTo?: string;
}

export function isEmailNotificationConfigured(): boolean {
  return (process.env.RESEND_API_KEY || '').trim().length > 0;
}

export function getNotificationRecipient(): string {
  return (process.env.NOTIFY_EMAIL_TO || DEFAULT_RECIPIENT).trim();
}

function siteOrigin(): string {
  const configured = (process.env.NEXT_PUBLIC_SITE_URL || '').trim();
  // A localhost value belongs to local development; never put it in an email.
  if (configured && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  const vercel = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim();
  if (vercel) return `https://${vercel}`;
  return 'https://lawyer-eight-pi.vercel.app';
}

export function buildSubmissionEmail(input: SubmissionEmailInput): SubmissionEmailContent {
  const isInquiry = input.kind === 'inquiry';
  const label = isInquiry ? 'New contact inquiry' : 'New consultation request';
  const adminPath = isInquiry ? '/admin/inquiries' : '/admin/consultations';

  const lines: string[] = [
    `${label} on the website.`,
    '',
    `Reference: ${input.reference}`,
    `Name: ${input.name}`,
    `Phone: ${input.phone}`,
  ];

  if (input.email) lines.push(`Email: ${input.email}`);
  if (input.service) lines.push(`Service: ${input.service}`);
  lines.push(`Language: ${input.locale === 'ar' ? 'Arabic' : 'English'}`);
  lines.push(`Received: ${input.receivedAt}`);

  if (input.message) {
    const trimmed =
      input.message.length > 600 ? `${input.message.slice(0, 600)}...` : input.message;
    lines.push('', 'Message:', trimmed);
  }

  lines.push('', `Open in the dashboard: ${siteOrigin()}${adminPath}`);

  return {
    subject: `${label}: ${input.reference} - ${input.name}`,
    text: lines.join('\n'),
    replyTo: input.email,
  };
}

export async function sendSubmissionEmail(input: SubmissionEmailInput): Promise<boolean> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) return false;

  const to = getNotificationRecipient();
  const from = (process.env.NOTIFY_EMAIL_FROM || DEFAULT_SENDER).trim();
  const { subject, text, replyTo } = buildSubmissionEmail(input);

  try {
    const response = await fetch(PROVIDER_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      console.error('[EMAIL_NOTIFICATION_REJECTED]', {
        status: response.status,
        reference: input.reference,
      });
      return false;
    }

    return true;
  } catch (error) {
    console.error('[EMAIL_NOTIFICATION_ERROR]', {
      reference: input.reference,
      reason: error instanceof Error ? error.name : 'unknown',
    });
    return false;
  }
}
