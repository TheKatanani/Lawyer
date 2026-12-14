import { describe, it, expect } from 'vitest';
import {
  applyScopedSaveToEntry,
  buildScopedSchedulingSave,
  createDrawerEntry,
  formatIsoToRiyadhInput,
  formatKsaDateTime,
  hasUnsavedDrawerEdits,
  parseRiyadhInputToUtcIso,
  reconcileEntryWithPoll,
  resolveConflictsWithServer,
  shouldIgnorePollResponse,
} from '@/components/admin/consultation-drawer-helpers';
import { ConsultationRequest } from '@/server/types';

function makeConsultation(overrides: Partial<ConsultationRequest> = {}): ConsultationRequest {
  return {
    id: 'consult-1',
    reference: 'CR-2026-0101',
    fullName: 'سارة الدوسري',
    phone: '+966501112233',
    serviceId: 'corporate-governance',
    serviceLabelSnapshot: { ar: 'حوكمة الشركات', en: 'Corporate Governance' },
    status: 'pending',
    locale: 'ar',
    assignedLawyerId: null,
    scheduledAt: null,
    appointmentTimezone: 'Asia/Riyadh',
    meetingType: 'unassigned',
    meetingLink: null,
    meetingAddress: null,
    notes: [],
    history: [],
    paymentStatus: 'unpaid',
    paymentMethod: 'office_cash',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('Consultation Drawer Asia/Riyadh Timezone Helpers', () => {
  it('converts Asia/Riyadh datetime-local input to canonical UTC ISO and back', () => {
    // 14:30 in Riyadh (UTC+3) === 11:30Z
    const utcIso = parseRiyadhInputToUtcIso('2026-12-20T14:30');
    expect(utcIso).toBe('2026-12-20T11:30:00.000Z');
    expect(formatIsoToRiyadhInput(utcIso)).toBe('2026-12-20T14:30');
    expect(formatKsaDateTime(utcIso)).toBe('2026-12-20 14:30');
  });

  it('handles UTC day boundary rollover cleanly in Asia/Riyadh', () => {
    // 01:15 in Riyadh (UTC+3) === 22:15Z on the previous day
    const utcIso = parseRiyadhInputToUtcIso('2026-12-20T01:15');
    expect(utcIso).toBe('2026-12-19T22:15:00.000Z');
    expect(formatIsoToRiyadhInput(utcIso)).toBe('2026-12-20T01:15');
    expect(formatKsaDateTime(utcIso)).toBe('2026-12-20 01:15');
  });

  it('rejects invalid calendar dates', () => {
    expect(parseRiyadhInputToUtcIso('2026-02-30T10:00')).toBeNull();
    expect(parseRiyadhInputToUtcIso('not-a-date')).toBeNull();
    expect(parseRiyadhInputToUtcIso('')).toBeNull();
  });
});

describe('Consultation Drawer Draft, Poll & Conflict Helpers', () => {
  it('builds scoped scheduling payload with only changed scheduling fields and applicable link/address', () => {
    const base = makeConsultation({
      assignedLawyerId: 'lawyer-1',
      scheduledAt: '2026-12-20T11:30:00.000Z',
      meetingType: 'online',
      meetingLink: 'https://meet.google.com/old',
      meetingAddress: 'Old Office Address',
    });
    const entry = createDrawerEntry(base);
    entry.draft.scheduledAt = '2026-12-21T16:00'; // changed -> 13:00Z
    entry.draft.meetingLink = 'https://meet.google.com/new'; // changed
    entry.draft.meetingAddress = 'Should Not Be Sent While Online';
    entry.noteText = 'Unsaved note should not be sent';

    const { payload, savedFields, validationError } = buildScopedSchedulingSave(entry);
    expect(validationError).toBeNull();
    expect(savedFields).toEqual(['scheduledAt', 'meetingLink']);
    expect(payload).toEqual({
      scheduledAt: '2026-12-21T13:00:00.000Z',
      meetingLink: 'https://meet.google.com/new',
    });
    expect(payload).not.toHaveProperty('status');
    expect(payload).not.toHaveProperty('noteText');
    expect(payload).not.toHaveProperty('paymentStatus');
    expect(payload).not.toHaveProperty('meetingAddress');
  });

  it('reconciles 10s poll by updating untouched fields while keeping edited fields, noteText, and feedback', () => {
    const initial = makeConsultation({
      assignedLawyerId: 'lawyer-1',
      meetingType: 'office',
      meetingAddress: 'الرياض - الدور 10',
    });
    const entry = createDrawerEntry(initial);
    entry.draft.assignedLawyerId = 'lawyer-2'; // locally edited
    entry.noteText = 'مسودة ملاحظة لم تحفظ بعد';
    entry.feedback = { error: null, success: 'رسالة حفظ سابقة' };

    const incoming = makeConsultation({
      assignedLawyerId: 'lawyer-1', // untouched on server
      meetingType: 'office',
      meetingAddress: 'الرياض - الدور 12', // updated on server while untouched locally
      notes: [
        {
          id: 'NOTE-1',
          authorUid: 'staff-2',
          authorName: 'Staff Two',
          text: 'ملاحظة من موظف آخر',
          createdAt: '2026-12-01T10:05:00.000Z',
        },
      ],
    });

    const reconciled = reconcileEntryWithPoll(entry, incoming);
    expect(reconciled.draft.assignedLawyerId).toBe('lawyer-2');
    expect(reconciled.draft.meetingAddress).toBe('الرياض - الدور 12');
    expect(reconciled.baseline.meetingAddress).toBe('الرياض - الدور 12');
    expect(reconciled.noteText).toBe('مسودة ملاحظة لم تحفظ بعد');
    expect(reconciled.feedback.success).toBe('رسالة حفظ سابقة');
    expect(reconciled.serverSnapshot.notes).toHaveLength(1);
    expect(reconciled.conflicts).toEqual({});
  });

  it('keeps local draft and records conflict when another staff member updates an edited field', () => {
    const initial = makeConsultation({ assignedLawyerId: 'lawyer-1' });
    const entry = createDrawerEntry(initial);
    entry.draft.assignedLawyerId = 'lawyer-2';

    const incoming = makeConsultation({ assignedLawyerId: 'lawyer-3' });
    const reconciled = reconcileEntryWithPoll(entry, incoming);

    expect(reconciled.draft.assignedLawyerId).toBe('lawyer-2');
    expect(reconciled.conflicts).toEqual({ assignedLawyerId: 'lawyer-3' });

    const resolved = resolveConflictsWithServer(reconciled);
    expect(resolved.draft.assignedLawyerId).toBe('lawyer-3');
    expect(resolved.conflicts).toEqual({});
  });

  it('ignores stale poll responses started before a save or while a save is in flight', () => {
    expect(shouldIgnorePollResponse(1, 2, 0, 0)).toBe(true); // started before save
    expect(shouldIgnorePollResponse(3, 2, 4, 0)).toBe(true); // out-of-order older poll
    expect(shouldIgnorePollResponse(5, 2, 4, 1)).toBe(true); // save still in flight
    expect(shouldIgnorePollResponse(5, 2, 4, 0)).toBe(false); // fresh poll
  });

  it('updates baseline only for saved fields after scoped scheduling or note save', () => {
    const initial = makeConsultation({ assignedLawyerId: 'lawyer-1' });
    const entry = createDrawerEntry(initial);
    entry.draft.assignedLawyerId = 'lawyer-2';
    entry.noteText = 'ملاحظة مهمة';

    // Save note only -> scheduling draft & baseline remain dirty
    const afterNoteSave = applyScopedSaveToEntry(
      entry,
      makeConsultation({
        assignedLawyerId: 'lawyer-1',
        notes: [
          {
            id: 'NOTE-1',
            authorUid: 'admin-1',
            authorName: 'Admin',
            text: 'ملاحظة مهمة',
            createdAt: '2026-12-01T10:10:00.000Z',
          },
        ],
      }),
      { kind: 'note' }
    );
    expect(afterNoteSave.noteText).toBe('');
    expect(afterNoteSave.serverSnapshot.notes).toHaveLength(1);
    expect(afterNoteSave.draft.assignedLawyerId).toBe('lawyer-2');
    expect(afterNoteSave.baseline.assignedLawyerId).toBe('lawyer-1');
    expect(hasUnsavedDrawerEdits(afterNoteSave)).toBe(true);

    // Re-add an unsaved note, then save scheduling only -> note stays intact
    afterNoteSave.noteText = 'ملاحظة جديدة أثناء الحفظ';
    const afterScheduleSave = applyScopedSaveToEntry(
      afterNoteSave,
      makeConsultation({
        assignedLawyerId: 'lawyer-2',
        status: 'pending',
      }),
      { kind: 'scheduling', savedFields: ['assignedLawyerId'] }
    );
    expect(afterScheduleSave.baseline.assignedLawyerId).toBe('lawyer-2');
    expect(afterScheduleSave.draft.assignedLawyerId).toBe('lawyer-2');
    expect(afterScheduleSave.noteText).toBe('ملاحظة جديدة أثناء الحفظ');
    expect(afterScheduleSave.serverSnapshot.status).toBe('pending');
  });
});
