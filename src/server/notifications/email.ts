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
  html: string;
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
    html: buildSubmissionEmailHtml(input),
    replyTo: input.email,
  };
}


const PALETTE = {
  canvas: '#F6F2EA',
  surface: '#FFFDFA',
  ink: '#202522',
  muted: '#555C56',
  gold: '#A28248',
  goldInk: '#725821',
  border: '#DAD5CB',
  signature: '#17241F',
  onDark: '#FAF7F0',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildSubmissionEmailHtml(input: SubmissionEmailInput): string {
  const isAr = input.locale === 'ar';
  const isInquiry = input.kind === 'inquiry';
  const adminPath = isInquiry ? '/admin/inquiries' : '/admin/consultations';
  const heading = isAr ? 'طلب جديد من الموقع' : 'New website submission';
  const kindLabel = isAr
    ? (isInquiry ? 'طلب تواصل' : 'طلب استشارة')
    : (isInquiry ? 'Contact inquiry' : 'Consultation request');
  const openLabel = isAr ? 'فتح الطلب في لوحة التحكم' : 'Open in the dashboard';
  const dir = isAr ? 'rtl' : 'ltr';
  const align = isAr ? 'right' : 'left';
  const adminUrl = `${siteOrigin()}${adminPath}`;

  // Values that must keep their own left-to-right order inside an Arabic email
  // (phone numbers, references, times) are isolated so bidi cannot reorder them.
  const rows: Array<{ label: string; value: string; ltr?: boolean }> = [
    { label: isAr ? 'المرجع' : 'Reference', value: input.reference, ltr: true },
    { label: isAr ? 'الاسم' : 'Name', value: input.name },
    { label: isAr ? 'الجوال' : 'Phone', value: input.phone, ltr: true },
  ];
  if (input.email) rows.push({ label: isAr ? 'البريد' : 'Email', value: input.email, ltr: true });
  if (input.service) rows.push({ label: isAr ? 'الخدمة' : 'Service', value: input.service });
  rows.push({ label: isAr ? 'اللغة' : 'Language', value: isAr ? 'العربية' : 'English' });
  rows.push({
    label: isAr ? 'وقت الاستلام' : 'Received',
    value: new Date(input.receivedAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
    ltr: true,
  });

  const rowsHtml = rows
    .map(
      ({ label, value, ltr }, index) => `
            <tr>
              <td style="padding:10px 0;border-top:${index === 0 ? '0' : `1px solid ${PALETTE.border}`};width:38%;vertical-align:top;color:${PALETTE.muted};font-size:13px;text-align:${align};">${escapeHtml(label)}</td>
              <td style="padding:10px 0;border-top:${index === 0 ? '0' : `1px solid ${PALETTE.border}`};vertical-align:top;color:${PALETTE.ink};font-size:14px;font-weight:600;text-align:${align};">${ltr ? `<span dir="ltr" style="unicode-bidi:isolate;display:inline-block;">${escapeHtml(value)}</span>` : escapeHtml(value)}</td>
            </tr>`
    )
    .join('');

  const messageHtml = input.message
    ? `
        <tr>
          <td style="padding:20px 28px 4px 28px;">
            <div style="background:${PALETTE.canvas};border-${isAr ? 'right' : 'left'}:3px solid ${PALETTE.gold};padding:16px 18px;color:${PALETTE.ink};font-size:14px;line-height:1.8;text-align:${align};">
              ${escapeHtml(input.message.length > 900 ? `${input.message.slice(0, 900)}…` : input.message).replace(/\n/g, '<br />')}
            </div>
          </td>
        </tr>`
    : '';

  return `<!DOCTYPE html>
<html dir="${dir}" lang="${isAr ? 'ar' : 'en'}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(heading)}</title>
  </head>
  <body style="margin:0;padding:24px 12px;background:${PALETTE.canvas};font-family:'Segoe UI',Tahoma,Arial,sans-serif;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;margin:0 auto;background:${PALETTE.surface};border:1px solid ${PALETTE.border};">
      <tr>
        <td style="height:3px;background:${PALETTE.gold};font-size:0;line-height:0;">&nbsp;</td>
      </tr>
      <tr>
        <td style="background:${PALETTE.signature};padding:22px 28px;text-align:${align};">
          <div style="color:${PALETTE.gold};font-size:13px;letter-spacing:1px;">${isAr ? 'شركة رياض محمد الزهراني للمحاماة والاستشارات القانونية' : 'Riyadh Mohammed Alzahrani Law Firm &amp; Legal Consultations'}</div>
          <div style="color:${PALETTE.onDark};font-size:20px;font-weight:700;margin-top:8px;">${escapeHtml(heading)}</div>
          <div style="color:${PALETTE.gold};font-size:12px;margin-top:6px;">${escapeHtml(kindLabel)}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:8px 28px 0 28px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">${rowsHtml}
          </table>
        </td>
      </tr>
      ${messageHtml}
      <tr>
        <td style="padding:22px 28px 8px 28px;text-align:${align};">
          <a href="${escapeHtml(adminUrl)}" style="display:inline-block;background:${PALETTE.signature};color:${PALETTE.onDark};text-decoration:none;font-size:14px;font-weight:600;padding:12px 22px;border:1px solid ${PALETTE.gold};">${escapeHtml(openLabel)}</a>
        </td>
      </tr>
      <tr>
        <td style="padding:18px 28px 24px 28px;border-top:1px solid ${PALETTE.border};color:${PALETTE.muted};font-size:11px;line-height:1.7;text-align:${align};">
          ${isAr ? 'أُرسلت هذه الرسالة تلقائياً من نموذج الموقع. لا ترد على هذا العنوان.' : 'Sent automatically by the website form. Do not reply to this address.'}
          <br />
          <span style="color:${PALETTE.goldInk};">${escapeHtml(adminUrl)}</span>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export async function sendSubmissionEmail(input: SubmissionEmailInput): Promise<boolean> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) return false;

  const to = getNotificationRecipient();
  const from = (process.env.NOTIFY_EMAIL_FROM || DEFAULT_SENDER).trim();
  const { subject, text, html, replyTo } = buildSubmissionEmail(input);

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
        html,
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
