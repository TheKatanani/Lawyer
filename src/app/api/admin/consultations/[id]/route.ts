import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/server/auth/session';
import { assertCapability } from '@/server/permissions/rbac';
import {
  appendAuditLog,
  deleteConsultationById,
  getConsultationById,
  saveConsultation,
} from '@/server/db/dal';
import { ConsultationStatus } from '@/server/types';

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }
    assertCapability(user.role, 'inquiries.read');

    const consultation = await getConsultationById(params.id);
    if (!consultation) {
      return NextResponse.json({ error: 'Consultation request not found.' }, { status: 404 });
    }

    return NextResponse.json({ consultation });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 403 });
  }
}

export async function PATCH(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }
    assertCapability(user.role, 'inquiries.update');

    const consultation = await getConsultationById(params.id);
    if (!consultation) {
      return NextResponse.json({ error: 'Consultation request not found.' }, { status: 404 });
    }

    const body = await req.json();
    const {
      status,
      assignedLawyerId,
      scheduledAt,
      meetingType,
      meetingLink,
      meetingAddress,
      noteText,
      paymentStatus,
      paymentMethod,
      paymentId,
    } = body;

    const previousStatus = consultation.status;
    const nowIso = new Date().toISOString();

    // 1. Status transition validation
    if (status && status !== previousStatus) {
      const validStatuses: ConsultationStatus[] = ['pending', 'confirmed', 'completed', 'cancelled'];
      if (!validStatuses.includes(status)) {
        return NextResponse.json({ error: `Invalid status: ${status}` }, { status: 400 });
      }

      // Specification requirement:
      // "Require assigned lawyer and a valid agreed appointment date/time before confirming."
      const effectiveLawyer = assignedLawyerId !== undefined ? assignedLawyerId : consultation.assignedLawyerId;
      const effectiveSchedule = scheduledAt !== undefined ? scheduledAt : consultation.scheduledAt;

      if (status === 'confirmed') {
        if (!effectiveLawyer || effectiveLawyer.trim() === '') {
          return NextResponse.json(
            { error: 'An assigned lawyer must be selected before confirming a consultation.' },
            { status: 400 }
          );
        }
        if (
          !effectiveSchedule ||
          typeof effectiveSchedule !== 'string' ||
          effectiveSchedule.trim() === '' ||
          Number.isNaN(Date.parse(effectiveSchedule))
        ) {
          return NextResponse.json(
            { error: 'An agreed appointment date & time must be specified before confirming a consultation.' },
            { status: 400 }
          );
        }
      }

      consultation.status = status;
      consultation.history.push({
        id: `H-${Date.now()}`,
        actorEmail: user.email,
        action: `STATUS_CHANGE_TO_${status.toUpperCase()}`,
        fromStatus: previousStatus,
        toStatus: status,
        details: {
          assignedLawyer: effectiveLawyer,
          scheduledAt: effectiveSchedule,
        },
        timestamp: nowIso,
      });
    }

    // 2. Lawyer Assignment
    if (assignedLawyerId !== undefined) {
      consultation.assignedLawyerId = assignedLawyerId || null;
    }

    // 3. Scheduling & Meeting details
    if (scheduledAt !== undefined) {
      if (scheduledAt === null || scheduledAt === '') {
        consultation.scheduledAt = null;
      } else if (typeof scheduledAt !== 'string' || Number.isNaN(Date.parse(scheduledAt))) {
        return NextResponse.json({ error: 'Invalid appointment date/time.' }, { status: 400 });
      } else {
        consultation.scheduledAt = new Date(scheduledAt).toISOString();
        consultation.appointmentTimezone = 'Asia/Riyadh';
      }
    }
    if (meetingType !== undefined) {
      consultation.meetingType = meetingType || null;
    }
    if (meetingLink !== undefined) {
      consultation.meetingLink = meetingLink || null;
    }
    if (meetingAddress !== undefined) {
      consultation.meetingAddress = meetingAddress || null;
    }

    // 4. Payment Management
    if (paymentStatus !== undefined && paymentStatus !== consultation.paymentStatus) {
      const prevPaymentStatus = consultation.paymentStatus || 'unpaid';
      consultation.paymentStatus = paymentStatus;
      if (paymentStatus === 'paid' && !consultation.paidAt) {
        consultation.paidAt = nowIso;
      }
      if (paymentMethod !== undefined) {
        consultation.paymentMethod = paymentMethod;
      }
      if (paymentId !== undefined) {
        consultation.paymentId = paymentId;
      }

      consultation.history.push({
        id: `H-${Date.now()}`,
        actorEmail: user.email,
        action: `PAYMENT_STATUS_CHANGED_TO_${String(paymentStatus).toUpperCase()}`,
        details: {
          fromPaymentStatus: prevPaymentStatus,
          toPaymentStatus: paymentStatus,
          method: paymentMethod || consultation.paymentMethod,
        },
        timestamp: nowIso,
      });
    }

    // 5. Internal Note Addition
    if (noteText && typeof noteText === 'string' && noteText.trim()) {
      consultation.notes.push({
        id: `NOTE-${Date.now()}`,
        authorUid: user.uid,
        authorName: user.displayName,
        text: noteText.trim(),
        createdAt: nowIso,
      });
    }

    consultation.updatedAt = nowIso;
    consultation.updatedBy = user.email;

    await saveConsultation(consultation);

    // Record audit log
    await appendAuditLog({
      id: `AUDIT-${Date.now()}`,
      actorUid: user.uid,
      actorEmail: user.email,
      action: 'CONSULTATION_UPDATED',
      targetType: 'consultationRequest',
      targetId: consultation.id,
      details: {
        reference: consultation.reference,
        status: consultation.status,
        assignedLawyerId: consultation.assignedLawyerId,
      },
      createdAt: nowIso,
    });

    return NextResponse.json({
      success: true,
      consultation,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Update failed.' }, { status: 403 });
  }
}

export async function DELETE(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }
    assertCapability(user.role, 'inquiries.purge');

    const consultation = await getConsultationById(params.id);
    if (!consultation) {
      return NextResponse.json({ error: 'Consultation request not found.' }, { status: 404 });
    }

    await deleteConsultationById(params.id);
    await appendAuditLog({
      id: `AUDIT-${Date.now()}`,
      actorUid: user.uid,
      actorEmail: user.email,
      action: 'CONSULTATION_DELETED',
      targetType: 'consultationRequest',
      targetId: params.id,
      details: { reference: consultation.reference, fullName: consultation.fullName },
      createdAt: new Date().toISOString(),
    });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Delete failed.' }, { status: 403 });
  }
}
