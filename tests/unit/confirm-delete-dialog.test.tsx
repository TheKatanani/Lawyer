import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ConfirmDeleteDialog,
  formatAdminDeleteErrorAr,
} from '@/components/admin/ConfirmDeleteDialog';
import { ServicesAdminManager } from '@/components/admin/ServicesAdminManager';
import { ConsultationsManager } from '@/components/admin/ConsultationsManager';

describe('ConfirmDeleteDialog & native confirm removal', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <ConfirmDeleteDialog
        open={false}
        title="تأكيد حذف الخدمة نهائياً"
        description={<p>Permanent deletion</p>}
        onCancel={() => {}}
        onConfirm={() => {}}
      />
    );
    expect(html).toBe('');
  });

  it('renders accessible alertdialog with Cancel first, permanent warning, and inline Arabic error', () => {
    const html = renderToStaticMarkup(
      <ConfirmDeleteDialog
        open
        title="تأكيد حذف الخدمة نهائياً"
        description={
          <p>
            هل أنت متأكد من حذف «التقاضي التجاري»؟ الحذف إجراء نهائي لا يمكن التراجع عنه.
          </p>
        }
        error={formatAdminDeleteErrorAr('الخدمة', 403)}
        onCancel={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby=');
    expect(html).toContain('aria-describedby=');
    expect(html).toContain('role="alert"');
    expect(html).toContain('لا تملك الصلاحية');

    const cancelIndex = html.indexOf('>إلغاء<');
    const confirmIndex = html.indexOf('تأكيد الحذف النهائي');
    expect(cancelIndex).toBeGreaterThan(-1);
    expect(confirmIndex).toBeGreaterThan(cancelIndex);
  });

  it('disables buttons and shows in-flight label while deleting to prevent double submission', () => {
    const html = renderToStaticMarkup(
      <ConfirmDeleteDialog
        open
        title="تأكيد حذف طلب الاستشارة نهائياً"
        description={<p>CR-2026-0001</p>}
        deleting
        onCancel={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('disabled=""');
    expect(html).toContain('جارٍ الحذف...');
  });

  it('maps HTTP and network failures to clear Arabic errors', () => {
    expect(formatAdminDeleteErrorAr('الخدمة', 401)).toContain('لا تملك الصلاحية');
    expect(formatAdminDeleteErrorAr('الخدمة', 403)).toContain('لا تملك الصلاحية');
    expect(formatAdminDeleteErrorAr('طلب الاستشارة', 404)).toContain('تعذّر العثور');
    expect(formatAdminDeleteErrorAr('الخدمة', 500)).toContain('فشل حذف الخدمة');
    expect(formatAdminDeleteErrorAr('طلب الاستشارة')).toContain('تعذّر الاتصال بالخادم');
  });

  it('removes native confirm() calls from ServicesAdminManager and ConsultationsManager', async () => {
    const fs = await import('fs');
    const path = await import('path');
    for (const rel of [
      'src/components/admin/ServicesAdminManager.tsx',
      'src/components/admin/ConsultationsManager.tsx',
    ]) {
      const source = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(source).not.toMatch(/\b(window\.)?confirm\s*\(/);
    }

    // Smoke-render both managers cleanly on server
    expect(
      renderToStaticMarkup(
        <ServicesAdminManager initialServices={[]} canPublish actorUid="admin-rma-01" />
      )
    ).toContain('إضافة مجال اختصاص / خدمة جديدة');

    expect(
      renderToStaticMarkup(
        <ConsultationsManager initialConsultations={[]} lawyers={[]} />
      )
    ).toContain('لا توجد طلبات استشارة مطابقة');
  });
});
