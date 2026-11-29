import { formatPaymentMethodLabel } from '@/lib/payment-labels';

export interface ConsultationPdfReceiptInput {
  reference: string;
  clientName?: string | null;
  clientPhone?: string | null;
  serviceName?: string | null;
  amountSar: number;
  currency?: string | null;
  paymentMethod?: string | null;
  paymentId?: string | null;
  paidAt?: string | null;
  locale?: string;
}

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/**
 * Wraps a JPEG byte buffer in a standalone, ISO-valid single-page A4 PDF (v1.4).
 * Using a pre-rendered Canvas JPEG guarantees full Arabic RTL ligatures and typography
 * across every browser and PDF viewer without external binary font assets.
 */
export function buildPdfFromJpegBytes(
  jpegBytes: Uint8Array,
  imageWidthPx: number,
  imageHeightPx: number
): Uint8Array {
  // Standard A4 portrait size in PostScript points (595.28 x 841.89)
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const contentStream = `q\n${pageWidth.toFixed(2)} 0 0 ${pageHeight.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;

  const objects: Array<{ id: number; parts: Uint8Array[] }> = [
    {
      id: 1,
      parts: [asciiBytes('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')],
    },
    {
      id: 2,
      parts: [asciiBytes('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n')],
    },
    {
      id: 3,
      parts: [
        asciiBytes(
          `3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 4 0 R >> >> /MediaBox [0 0 ${pageWidth.toFixed(2)} ${pageHeight.toFixed(2)}] /Contents 5 0 R >>\nendobj\n`
        ),
      ],
    },
    {
      id: 4,
      parts: [
        asciiBytes(
          `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imageWidthPx} /Height ${imageHeightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
        ),
        jpegBytes,
        asciiBytes('\nendstream\nendobj\n'),
      ],
    },
    {
      id: 5,
      parts: [
        asciiBytes(
          `5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
        ),
      ],
    },
  ];

  const header = asciiBytes('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const bodyChunks: Uint8Array[] = [header];
  const offsets: number[] = [0];
  let cursor = header.length;

  for (const obj of objects) {
    offsets.push(cursor);
    for (const part of obj.parts) {
      bodyChunks.push(part);
      cursor += part.length;
    }
  }

  const xrefStart = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  bodyChunks.push(asciiBytes(xrefLines.join('') + trailer));

  return concatUint8Arrays(bodyChunks);
}

function loadImageOptional(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export async function downloadConsultationReceiptPdf(
  input: ConsultationPdfReceiptInput
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  try {
    await document.fonts?.ready;
  } catch {
    // Proceed cleanly if document.fonts is unavailable
  }

  const width = 1240;
  const height = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    window.print();
    return;
  }

  const isAr = input.locale !== 'en';
  const currency = (input.currency || 'SAR').toUpperCase();
  const formattedMethod = formatPaymentMethodLabel(input.paymentMethod, input.locale || 'ar');
  const paidDateText = input.paidAt
    ? new Date(input.paidAt).toLocaleString(isAr ? 'ar-SA' : 'en-US', {
        timeZone: 'Asia/Riyadh',
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : new Date().toLocaleDateString(isAr ? 'ar-SA' : 'en-US');

  // Background
  ctx.fillStyle = '#F6F2EA';
  ctx.fillRect(0, 0, width, height);

  // Outer official receipt sheet
  const margin = 64;
  const cardW = width - margin * 2;
  const cardH = height - margin * 2;
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, margin, margin, cardW, cardH, 20);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#DFD6C5';
  ctx.stroke();

  // Top gold prestige strip
  ctx.fillStyle = '#B89758';
  ctx.fillRect(margin, margin, cardW, 14);

  // Dark executive header banner inside sheet
  const headerY = margin + 40;
  const headerH = 210;
  ctx.fillStyle = '#202522';
  drawRoundedRect(ctx, margin + 48, headerY, cardW - 96, headerH, 14);
  ctx.fill();

  const logo = await loadImageOptional('/logo-gold-emblem.png');
  if (logo) {
    const logoSize = 110;
    const logoX = isAr ? width - margin - 48 - 32 - logoSize : margin + 48 + 32;
    ctx.drawImage(logo, logoX, headerY + 50, logoSize, logoSize);
  }

  ctx.direction = isAr ? 'rtl' : 'ltr';
  ctx.textAlign = isAr ? 'right' : 'left';
  const textX = isAr
    ? width - margin - 48 - (logo ? 170 : 36)
    : margin + 48 + (logo ? 170 : 36);

  ctx.fillStyle = '#D4B778';
  ctx.font = 'bold 20px "IBM Plex Sans Arabic", "Manrope", Tahoma, Arial, sans-serif';
  ctx.fillText(
    isAr
      ? 'إيصال سداد إلكتروني رسمي — استشارة قانونية'
      : 'OFFICIAL ELECTRONIC RECEIPT — LEGAL CONSULTATION',
    textX,
    headerY + 66
  );

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 30px "Noto Naskh Arabic", "IBM Plex Sans Arabic", "Manrope", Tahoma, sans-serif';
  ctx.fillText(
    isAr
      ? 'شركة رياض محمد الزهراني للمحاماة والاستشارات القانونية'
      : 'Riyadh Mohammed Alzahrani Law Firm',
    textX,
    headerY + 120
  );

  ctx.fillStyle = '#C9C4B8';
  ctx.font = '18px "IBM Plex Sans Arabic", "Manrope", Tahoma, sans-serif';
  ctx.fillText(
    isAr
      ? 'جدة، المملكة العربية السعودية · info@riyadhalzahrani.com · www.riyadhalzahrani.com'
      : 'Jeddah, Saudi Arabia · info@riyadhalzahrani.com · www.riyadhalzahrani.com',
    textX,
    headerY + 162
  );

  // Reference & Paid Status Pill Row
  let cursorY = headerY + headerH + 54;
  ctx.fillStyle = '#FAF7F1';
  drawRoundedRect(ctx, margin + 48, cursorY, cardW - 96, 110, 12);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#E5DEC9';
  ctx.stroke();

  ctx.textAlign = isAr ? 'right' : 'left';
  ctx.fillStyle = '#6B726E';
  ctx.font = '20px "IBM Plex Sans Arabic", "Manrope", Tahoma, sans-serif';
  ctx.fillText(
    isAr ? 'رقم مرجع الطلب' : 'Consultation Reference',
    isAr ? width - margin - 82 : margin + 82,
    cursorY + 42
  );
  ctx.fillStyle = '#202522';
  ctx.font = 'bold 32px monospace';
  ctx.fillText(
    input.reference || '-',
    isAr ? width - margin - 82 : margin + 82,
    cursorY + 84
  );

  // Paid Status pill on opposite side
  const pillX = isAr ? margin + 82 : width - margin - 260;
  ctx.fillStyle = '#ECFDF5';
  drawRoundedRect(ctx, pillX, cursorY + 30, 180, 50, 25);
  ctx.fill();
  ctx.strokeStyle = '#6EE7B7';
  ctx.stroke();
  ctx.fillStyle = '#065F46';
  ctx.textAlign = 'center';
  ctx.font = 'bold 22px "IBM Plex Sans Arabic", "Manrope", Tahoma, sans-serif';
  ctx.fillText(isAr ? 'تم السداد ✓' : 'PAID ✓', pillX + 90, cursorY + 63);

  // Key-value details table
  cursorY += 155;
  const rows: Array<{ label: string; value: string; ltr?: boolean }> = [
    {
      label: isAr ? 'اسم العميل' : 'Client Name',
      value: input.clientName?.trim() || (isAr ? 'عميل الاستشارة' : 'Consultation Client'),
    },
    {
      label: isAr ? 'رقم التواصل' : 'Contact Phone',
      value: input.clientPhone?.trim() || '—',
      ltr: true,
    },
    {
      label: isAr ? 'الخدمة القانونية' : 'Legal Service',
      value: input.serviceName?.trim() || (isAr ? 'استشارة قانونية' : 'Legal Consultation'),
    },
    {
      label: isAr ? 'وسيلة الدفع' : 'Payment Method',
      value: formattedMethod,
    },
    {
      label: isAr ? 'رقم العملية في ميسّر' : 'Moyasar Transaction ID',
      value: input.paymentId?.trim() || '—',
      ltr: true,
    },
    {
      label: isAr ? 'تاريخ وتوقيت السداد (KSA)' : 'Payment Timestamp (KSA)',
      value: paidDateText,
    },
  ];

  for (const row of rows) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(margin + 48, cursorY, cardW - 96, 84);
    ctx.beginPath();
    ctx.moveTo(margin + 48, cursorY + 84);
    ctx.lineTo(width - margin - 48, cursorY + 84);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#ECE6DA';
    ctx.stroke();

    ctx.direction = isAr ? 'rtl' : 'ltr';
    ctx.textAlign = isAr ? 'right' : 'left';
    ctx.fillStyle = '#6B726E';
    ctx.font = '22px "IBM Plex Sans Arabic", "Manrope", Tahoma, sans-serif';
    ctx.fillText(row.label, isAr ? width - margin - 72 : margin + 72, cursorY + 50);

    ctx.direction = row.ltr ? 'ltr' : isAr ? 'rtl' : 'ltr';
    ctx.textAlign = isAr ? 'left' : 'right';
    ctx.fillStyle = '#202522';
    ctx.font = row.ltr
      ? 'bold 21px monospace'
      : 'bold 23px "IBM Plex Sans Arabic", "Manrope", Tahoma, sans-serif';
    ctx.fillText(row.value, isAr ? margin + 72 : width - margin - 72, cursorY + 50);

    cursorY += 94;
  }

  // Amount Paid Highlight Card
  cursorY += 36;
  ctx.fillStyle = '#202522';
  drawRoundedRect(ctx, margin + 48, cursorY, cardW - 96, 130, 14);
  ctx.fill();

  ctx.direction = isAr ? 'rtl' : 'ltr';
  ctx.textAlign = isAr ? 'right' : 'left';
  ctx.fillStyle = '#D4B778';
  ctx.font = '20px "IBM Plex Sans Arabic", "Manrope", Tahoma, sans-serif';
  ctx.fillText(
    isAr ? 'إجمالي الرسوم المسددة' : 'Total Consultation Fee Paid',
    isAr ? width - margin - 82 : margin + 82,
    cursorY + 50
  );
  ctx.fillStyle = '#E8E3D9';
  ctx.font = '18px "IBM Plex Sans Arabic", "Manrope", Tahoma, sans-serif';
  ctx.fillText(
    isAr ? 'عملية إلكترونية موثقة' : 'Authorized Electronic Settlement',
    isAr ? width - margin - 82 : margin + 82,
    cursorY + 88
  );

  ctx.direction = 'ltr';
  ctx.textAlign = isAr ? 'left' : 'right';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 42px "Manrope", Tahoma, sans-serif';
  const amountDisplay = `${Number(input.amountSar || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
  ctx.fillText(amountDisplay, isAr ? margin + 82 : width - margin - 82, cursorY + 80);

  // Regulatory Footer Notice
  const footerY = height - margin - 130;
  ctx.direction = isAr ? 'rtl' : 'ltr';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#6B726E';
  ctx.font = '18px "IBM Plex Sans Arabic", "Manrope", Tahoma, sans-serif';
  ctx.fillText(
    isAr
      ? 'هذا المستند يُعد إيصال سداد إلكتروني صادر عن شركة رياض محمد الزهراني للمحاماة والاستشارات القانونية.'
      : 'Official Electronic Receipt issued by Riyadh Mohammed Alzahrani Law Firm & Legal Consultations.',
    width / 2,
    footerY
  );
  ctx.fillStyle = '#968D7D';
  ctx.font = '16px "IBM Plex Sans Arabic", "Manrope", Tahoma, sans-serif';
  ctx.fillText(
    isAr
      ? 'للتواصل السريع: 966557775504+ · يُحفظ هذا الإيصال كمرجع لملف الاستشارة.'
      : 'Support: +966 55 777 5504 · Retain this receipt for your consultation records.',
    width / 2,
    footerY + 36
  );

  // Export Canvas JPEG -> Real Binary PDF Download
  const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
  const base64 = dataUrl.split(',')[1] || '';
  const binStr = atob(base64);
  const jpegBytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    jpegBytes[i] = binStr.charCodeAt(i);
  }

  const pdfBytes = buildPdfFromJpegBytes(jpegBytes, width, height);
  const blob = new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = `receipt-${input.reference || 'consultation'}.pdf`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}
