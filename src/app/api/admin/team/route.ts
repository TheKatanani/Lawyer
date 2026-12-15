import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/server/auth/session';
import { assertCapability } from '@/server/permissions/rbac';
import {
  appendAuditLog,
  getTeamMemberDoc,
  listTeamMemberDocs,
  saveTeamMemberDoc,
} from '@/server/db/dal';
import { TeamMemberDocument, TeamMemberRevision } from '@/server/types';
import { publishTeamMemberPaired } from '@/server/repositories/content';
import { revalidateSiteRoutes } from '@/server/utils/revalidate';

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }
    assertCapability(user.role, 'content.edit');

    const members = await listTeamMemberDocs();
    const enriched = members.map((m) => {
      const arPtr = m.locales?.ar;
      const enPtr = m.locales?.en;
      const arRevId = arPtr?.publishedRevisionId || arPtr?.draftRevisionId || '';
      const enRevId = enPtr?.publishedRevisionId || enPtr?.draftRevisionId || '';
      const arRev = arRevId ? m.revisions?.[arRevId] : null;
      const enRev = enRevId ? m.revisions?.[enRevId] : null;
      return {
        ...m,
        revisions: {
          ar: arRev || null,
          en: enRev || null,
        },
        isPublished: Boolean(arPtr?.publishedRevisionId && enPtr?.publishedRevisionId),
      };
    });

    return NextResponse.json({ team: enriched });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 403 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }
    assertCapability(user.role, 'content.edit');

    const body = await req.json();
    const {
      fullNameAr,
      fullNameEn,
      positionTitleAr,
      positionTitleEn,
      summaryAr,
      summaryEn,
      practiceAreasAr = [],
      practiceAreasEn = [],
      spokenLanguagesAr = ['العربية', 'الإنجليزية'],
      spokenLanguagesEn = ['Arabic', 'English'],
      verifiedCredentialsAr = [],
      verifiedCredentialsEn = [],
      portraitAssetId,
      portraitAltAr,
      portraitAltEn,
      portraitDecorative = false,
      customSlug,
      sortOrder,
      publishImmediately = false,
    } = body;

    if (publishImmediately) {
      assertCapability(user.role, 'content.publish');
    }

    if (!fullNameAr?.trim() || !fullNameEn?.trim()) {
      return NextResponse.json(
        { error: 'Bilingual full names (Arabic and English) are strictly required.' },
        { status: 400 }
      );
    }

    const rawSlug =
      customSlug ||
      fullNameEn
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
    const memberId = rawSlug || `lawyer-${Date.now()}`;

    if (await getTeamMemberDoc(memberId)) {
      return NextResponse.json(
        { error: 'A team member with this identifier/slug already exists.' },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const arRevId = `rev-tm-${memberId}-ar-1`;
    const enRevId = `rev-tm-${memberId}-en-1`;
    const totalMembers = (await listTeamMemberDocs()).length;

    const arRev: TeamMemberRevision = {
      id: arRevId,
      entityId: memberId,
      schemaVersion: 1,
      locale: 'ar',
      title: fullNameAr.trim(),
      slug: memberId,
      fullName: fullNameAr.trim(),
      positionTitle: positionTitleAr?.trim() || '',
      summary: summaryAr?.trim() || fullNameAr.trim(),
      practiceAreas: Array.isArray(practiceAreasAr) ? practiceAreasAr.filter(Boolean) : [],
      spokenLanguages: Array.isArray(spokenLanguagesAr) ? spokenLanguagesAr.filter(Boolean) : ['العربية'],
      verifiedCredentials: Array.isArray(verifiedCredentialsAr)
        ? verifiedCredentialsAr.filter(Boolean)
        : [],
      portraitAssetId: portraitAssetId?.trim() || undefined,
      portraitAlt: portraitAltAr?.trim() || undefined,
      portraitDecorative: Boolean(portraitDecorative),
      blocks: [{ id: 'b1', type: 'paragraph', data: { text: summaryAr?.trim() || fullNameAr.trim() } }],
      seo: {
        title: fullNameAr.trim(),
        description: summaryAr?.trim() || fullNameAr.trim(),
      },
      approvalEvidenceRefs: [],
      createdBy: user.uid,
      createdAt: nowIso,
    };

    const enRev: TeamMemberRevision = {
      id: enRevId,
      entityId: memberId,
      schemaVersion: 1,
      locale: 'en',
      title: fullNameEn.trim(),
      slug: memberId,
      fullName: fullNameEn.trim(),
      positionTitle: positionTitleEn?.trim() || '',
      summary: summaryEn?.trim() || fullNameEn.trim(),
      practiceAreas: Array.isArray(practiceAreasEn) ? practiceAreasEn.filter(Boolean) : [],
      spokenLanguages: Array.isArray(spokenLanguagesEn)
        ? spokenLanguagesEn.filter(Boolean)
        : ['Arabic', 'English'],
      verifiedCredentials: Array.isArray(verifiedCredentialsEn)
        ? verifiedCredentialsEn.filter(Boolean)
        : [],
      portraitAssetId: portraitAssetId?.trim() || undefined,
      portraitAlt: portraitAltEn?.trim() || undefined,
      portraitDecorative: Boolean(portraitDecorative),
      blocks: [{ id: 'b1', type: 'paragraph', data: { text: summaryEn?.trim() || fullNameEn.trim() } }],
      seo: {
        title: fullNameEn.trim(),
        description: summaryEn?.trim() || fullNameEn.trim(),
      },
      approvalEvidenceRefs: [],
      createdBy: user.uid,
      createdAt: nowIso,
    };

    const newMember: TeamMemberDocument = {
      id: memberId,
      schemaVersion: 1,
      version: 1,
      sortOrder: Number(sortOrder) || totalMembers + 1,
      relatedServiceIds: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: user.uid,
      updatedBy: user.uid,
      isPublished: false,
      locales: {
        ar: {
          workflow: publishImmediately ? 'approved' : 'draft',
          draftRevisionId: arRevId,
          approvedRevisionId: publishImmediately ? arRevId : undefined,
          slug: memberId,
        },
        en: {
          workflow: publishImmediately ? 'approved' : 'draft',
          draftRevisionId: enRevId,
          approvedRevisionId: publishImmediately ? enRevId : undefined,
          slug: memberId,
        },
      },
      revisions: {
        [arRevId]: arRev,
        [enRevId]: enRev,
      },
    };

    await saveTeamMemberDoc(newMember);

    if (publishImmediately) {
      await publishTeamMemberPaired(memberId, user.uid);
    }

    revalidateSiteRoutes([`/ar/team/${memberId}`, `/en/team/${memberId}`]);
    await appendAuditLog({
      actorUid: user.uid,
      actorEmail: user.email,
      action: 'TEAM_MEMBER_CREATED',
      targetType: 'teamMember',
      targetId: memberId,
      details: { memberId, fullNameAr, fullNameEn, publishImmediately },
      createdAt: nowIso,
    });

    return NextResponse.json({ success: true, memberId }, { status: 201 });
  } catch (err: any) {
    const msg = err?.message || 'Team creation failed';
    return NextResponse.json({ error: msg }, { status: msg.startsWith('Forbidden') ? 403 : 400 });
  }
}
