import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import AdminServicesPage from '@/app/admin/services/page';
import AdminLayout from '@/app/admin/layout';
import AdminOverviewPage from '@/app/admin/page';

const { session, audits } = vi.hoisted(() => ({ session: vi.fn(), audits: vi.fn(async () => []) }));
vi.mock('@/server/auth/session', () => ({ getSessionUser: session }));
vi.mock('@/components/admin/SignoutButton', () => ({ AdminSignoutButton: () => null }));
vi.mock('@/server/repositories/content', () => ({
  getAllServices: async () => [
    { id: 'qa-service', audiences: [], locales: { ar: {}, en: {} } },
  ],
}));
vi.mock('@/server/db/firestore', () => ({ pingFirestore: async () => ({ ok: true }) }));
vi.mock('@/server/db/dal', () => ({
  listArticleDocs: async () => [],
  listConsultations: async () => [],
  listInquiriesDocs: async () => [],
  listServiceDocs: async () => [],
  listTeamMemberDocs: async () => [],
  listAuditLogs: audits,
}));

it.each(['super_admin', 'admin', 'editor', 'inquiry_manager'])(
  'shows the expected sidebar and overview destinations for %s',
  async (role) => {
    session.mockResolvedValue({ uid: 'qa-' + role, displayName: 'QA', role });
    audits.mockClear();
    const sidebar = renderToStaticMarkup(await AdminLayout({ children: null }));
    const overview = renderToStaticMarkup(await AdminOverviewPage());
    const content = role !== 'inquiry_manager';
    const intake = role !== 'editor';
    const audit = role === 'super_admin' || role === 'admin';
    const links = (html: string) => Array.from(html.matchAll(/href="(\/admin[^"]*)"/g), m => m[1]).sort();
    const common = [
      ...(content ? ['/admin/services', '/admin/media'] : []),
      ...(intake ? ['/admin/consultations', '/admin/inquiries'] : []),
      ...(audit ? ['/admin/audit'] : []),
    ];
    expect(links(sidebar)).toEqual([
      '/admin', ...common,
      ...(content ? ['/admin/team', '/admin/insights'] : []),
      ...(intake ? ['/admin/invoices'] : []),
      ...(role === 'super_admin' ? ['/admin/settings', '/admin/administrators'] : []),
    ].sort());
    expect(audits).toHaveBeenCalledTimes(audit ? 1 : 0);
    expect(links(overview)).toEqual(common.sort());

    const services = renderToStaticMarkup(await AdminServicesPage());
    expect(services.includes('تعديل تفاصيل الخدمة')).toBe(content);
    expect(services.includes('نشر متزامن')).toBe(role === 'super_admin' || role === 'admin');
  }
);
