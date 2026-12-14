import { ConsultationRequest } from '@/server/types';

export type SchedulingFieldKey =
  | 'assignedLawyerId'
  | 'scheduledAt'
  | 'meetingType'
  | 'meetingLink'
  | 'meetingAddress';

export const SCHEDULING_FIELD_KEYS: readonly SchedulingFieldKey[] = [
  'assignedLawyerId',
  'scheduledAt',
  'meetingType',
  'meetingLink',
  'meetingAddress',
];

export const SCHEDULING_FIELD_LABELS_AR: Record<SchedulingFieldKey, string> = {
  assignedLawyerId: 'المحامي المسؤول',
  scheduledAt: 'تاريخ ووقت الموعد',
  meetingType: 'نوع الجلسة',
  meetingLink: 'رابط الاجتماع',
  meetingAddress: 'عنوان المقر',
};

export interface SchedulingDraft {
  assignedLawyerId: string;
  /** Value for <input type="datetime-local"> formatted in Asia/Riyadh (YYYY-MM-DDTHH:mm) or '' */
  scheduledAt: string;
  meetingType: 'online' | 'office' | 'unassigned';
  meetingLink: string;
  meetingAddress: string;
}

export type SaveScope =
  | { kind: 'scheduling'; savedFields: SchedulingFieldKey[] }
  | { kind: 'note' }
  | { kind: 'status' };

export interface ConsultationDrawerEntry {
  serverSnapshot: ConsultationRequest;
  baseline: SchedulingDraft;
  draft: SchedulingDraft;
  noteText: string;
  /** Maps conflicted field -> conflicting server value formatted for the drawer */
  conflicts: Partial<Record<SchedulingFieldKey, string>>;
  feedback: {
    error: string | null;
    success: string | null;
  };
}

const RIYADH_TIMEZONE = 'Asia/Riyadh';
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

function getRiyadhParts(date: Date): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: RIYADH_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value || '';

  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  };
}

/**
 * Formats an ISO instant as `YYYY-MM-DD HH:mm` in Asia/Riyadh regardless of browser timezone.
 */
export function formatKsaDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const { year, month, day, hour, minute } = getRiyadhParts(date);
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

/**
 * Formats an ISO instant as `HH:mm` in Asia/Riyadh regardless of browser timezone.
 */
export function formatKsaTimeOnly(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const { hour, minute } = getRiyadhParts(date);
  return `${hour}:${minute}`;
}

/**
 * Converts a stored UTC ISO instant to a `<input type="datetime-local">` value in Asia/Riyadh.
 */
export function formatIsoToRiyadhInput(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const { year, month, day, hour, minute } = getRiyadhParts(date);
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

/**
 * Interprets a `YYYY-MM-DDTHH:mm` datetime-local string in Asia/Riyadh (UTC+03:00)
 * and returns the equivalent canonical UTC ISO string (`...Z`), independent of browser timezone.
 */
export function parseRiyadhInputToUtcIso(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  // Validate calendar day (reject rollover like Feb 30 or Apr 31) before subtracting UTC+3 offset.
  const riyadhWallMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(riyadhWallMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return new Date(riyadhWallMs - RIYADH_OFFSET_MS).toISOString();
}

export function extractSchedulingDraft(record: ConsultationRequest): SchedulingDraft {
  return {
    assignedLawyerId: record.assignedLawyerId || '',
    scheduledAt: formatIsoToRiyadhInput(record.scheduledAt),
    meetingType: record.meetingType || 'unassigned',
    meetingLink: record.meetingLink || '',
    meetingAddress: record.meetingAddress || '',
  };
}

export function createDrawerEntry(record: ConsultationRequest): ConsultationDrawerEntry {
  const initialDraft = extractSchedulingDraft(record);
  return {
    serverSnapshot: record,
    baseline: { ...initialDraft },
    draft: { ...initialDraft },
    noteText: '',
    conflicts: {},
    feedback: { error: null, success: null },
  };
}

function areFieldValuesEqual(
  field: SchedulingFieldKey,
  a: SchedulingDraft[SchedulingFieldKey],
  b: SchedulingDraft[SchedulingFieldKey]
): boolean {
  if (field === 'meetingLink' || field === 'meetingAddress') {
    return String(a).trim() === String(b).trim();
  }
  return a === b;
}

/**
 * Computes only the changed scheduling fields to save in "حفظ التعديلات":
 * assigned lawyer, appointment time, meeting type, and the applicable link or address.
 * Never includes status, payment details, or notes.
 */
export function buildScopedSchedulingSave(entry: ConsultationDrawerEntry): {
  payload: Record<string, string | null>;
  savedFields: SchedulingFieldKey[];
  validationError: string | null;
} {
  const payload: Record<string, string | null> = {};
  const savedFields: SchedulingFieldKey[] = [];
  const { draft, baseline } = entry;

  if (!areFieldValuesEqual('assignedLawyerId', draft.assignedLawyerId, baseline.assignedLawyerId)) {
    payload.assignedLawyerId = draft.assignedLawyerId || null;
    savedFields.push('assignedLawyerId');
  }

  if (!areFieldValuesEqual('scheduledAt', draft.scheduledAt, baseline.scheduledAt)) {
    if (draft.scheduledAt.trim() === '') {
      payload.scheduledAt = null;
      savedFields.push('scheduledAt');
    } else {
      const utcIso = parseRiyadhInputToUtcIso(draft.scheduledAt);
      if (!utcIso) {
        return {
          payload: {},
          savedFields: [],
          validationError: 'صيغة تاريخ ووقت الموعد غير صالحة.',
        };
      }
      payload.scheduledAt = utcIso;
      savedFields.push('scheduledAt');
    }
  }

  if (!areFieldValuesEqual('meetingType', draft.meetingType, baseline.meetingType)) {
    payload.meetingType = draft.meetingType;
    savedFields.push('meetingType');
  }

  if (draft.meetingType === 'online') {
    if (!areFieldValuesEqual('meetingLink', draft.meetingLink, baseline.meetingLink)) {
      payload.meetingLink = draft.meetingLink.trim() || null;
      savedFields.push('meetingLink');
    }
  } else if (draft.meetingType === 'office') {
    if (!areFieldValuesEqual('meetingAddress', draft.meetingAddress, baseline.meetingAddress)) {
      payload.meetingAddress = draft.meetingAddress.trim() || null;
      savedFields.push('meetingAddress');
    }
  }

  return { payload, savedFields, validationError: null };
}

export function hasSchedulingChanges(entry?: ConsultationDrawerEntry | null): boolean {
  if (!entry) return false;
  const { savedFields, validationError } = buildScopedSchedulingSave(entry);
  return validationError !== null || savedFields.length > 0;
}

export function hasUnsavedDrawerEdits(entry?: ConsultationDrawerEntry | null): boolean {
  if (!entry) return false;
  return hasSchedulingChanges(entry) || entry.noteText.trim().length > 0;
}

/**
 * Guards poll updates against stale responses started before a save or newer poll,
 * as well as polls returning while a save mutation is still in flight.
 */
export function shouldIgnorePollResponse(
  pollStartSeq: number,
  latestSaveSeq: number,
  latestAppliedPollSeq: number,
  inFlightSaveCount: number
): boolean {
  if (inFlightSaveCount > 0) return true;
  if (pollStartSeq < latestSaveSeq) return true;
  if (pollStartSeq < latestAppliedPollSeq) return true;
  return false;
}

/**
 * Reconciles an incoming server poll record into an open drawer entry:
 * - Updates serverSnapshot (status, notes list, history, updatedAt, payment info).
 * - Updates untouched scheduling fields in both baseline and draft.
 * - Preserves locally edited scheduling fields and unsaved noteText.
 * - Preserves save/error feedback.
 * - Flags conflicts when another staff member changed a field currently being edited.
 */
export function reconcileEntryWithPoll(
  entry: ConsultationDrawerEntry,
  incomingRecord: ConsultationRequest
): ConsultationDrawerEntry {
  const incomingFields = extractSchedulingDraft(incomingRecord);
  const nextBaseline: SchedulingDraft = { ...entry.baseline };
  const nextDraft: SchedulingDraft = { ...entry.draft };
  const nextConflicts: Partial<Record<SchedulingFieldKey, string>> = {};

  for (const field of SCHEDULING_FIELD_KEYS) {
    const isLocallyEdited = !areFieldValuesEqual(field, entry.draft[field], entry.baseline[field]);
    const didServerChange = !areFieldValuesEqual(field, incomingFields[field], entry.baseline[field]);

    if (!isLocallyEdited) {
      if (didServerChange) {
        (nextBaseline as Record<SchedulingFieldKey, string>)[field] = incomingFields[field];
        (nextDraft as Record<SchedulingFieldKey, string>)[field] = incomingFields[field];
      }
    } else if (didServerChange && !areFieldValuesEqual(field, incomingFields[field], entry.draft[field])) {
      nextConflicts[field] = incomingFields[field];
    }
  }

  return {
    ...entry,
    serverSnapshot: incomingRecord,
    baseline: nextBaseline,
    draft: nextDraft,
    conflicts: nextConflicts,
  };
}

/**
 * Applies a server-confirmed scoped save result to an entry, updating the baseline
 * only for the fields saved by that action and preserving unrelated draft edits.
 */
export function applyScopedSaveToEntry(
  entry: ConsultationDrawerEntry,
  savedRecord: ConsultationRequest,
  scope: SaveScope
): ConsultationDrawerEntry {
  const incomingFields = extractSchedulingDraft(savedRecord);
  const nextBaseline: SchedulingDraft = { ...entry.baseline };
  const nextDraft: SchedulingDraft = { ...entry.draft };
  const nextConflicts: Partial<Record<SchedulingFieldKey, string>> = { ...entry.conflicts };

  if (scope.kind === 'scheduling') {
    const savedSet = new Set<SchedulingFieldKey>(scope.savedFields);
    for (const field of savedSet) {
      (nextBaseline as Record<SchedulingFieldKey, string>)[field] = incomingFields[field];
      (nextDraft as Record<SchedulingFieldKey, string>)[field] = incomingFields[field];
      delete nextConflicts[field];
    }
    for (const field of SCHEDULING_FIELD_KEYS) {
      if (savedSet.has(field)) continue;
      const isLocallyEdited = !areFieldValuesEqual(field, nextDraft[field], nextBaseline[field]);
      const didServerChange = !areFieldValuesEqual(field, incomingFields[field], nextBaseline[field]);
      if (isLocallyEdited && didServerChange && !areFieldValuesEqual(field, incomingFields[field], nextDraft[field])) {
        nextConflicts[field] = incomingFields[field];
      } else if (!didServerChange || !isLocallyEdited) {
        delete nextConflicts[field];
      }
    }
  } else {
    // Note-only and status-only saves do not overwrite scheduling baselines for edited fields;
    // any concurrent staff change to a dirty scheduling field remains visible as a conflict.
    for (const field of SCHEDULING_FIELD_KEYS) {
      const isLocallyEdited = !areFieldValuesEqual(field, nextDraft[field], nextBaseline[field]);
      const didServerChange = !areFieldValuesEqual(field, incomingFields[field], nextBaseline[field]);
      if (isLocallyEdited && didServerChange && !areFieldValuesEqual(field, incomingFields[field], nextDraft[field])) {
        nextConflicts[field] = incomingFields[field];
      } else if (!didServerChange || !isLocallyEdited) {
        delete nextConflicts[field];
      }
    }
  }

  return {
    ...entry,
    serverSnapshot: savedRecord,
    baseline: nextBaseline,
    draft: nextDraft,
    noteText: scope.kind === 'note' ? '' : entry.noteText,
    conflicts: nextConflicts,
  };
}

/**
 * Replaces any conflicted draft fields with the latest server values and clears conflict flags.
 */
export function resolveConflictsWithServer(entry: ConsultationDrawerEntry): ConsultationDrawerEntry {
  const serverFields = extractSchedulingDraft(entry.serverSnapshot);
  const nextBaseline: SchedulingDraft = { ...entry.baseline };
  const nextDraft: SchedulingDraft = { ...entry.draft };

  for (const field of Object.keys(entry.conflicts) as SchedulingFieldKey[]) {
    (nextBaseline as Record<SchedulingFieldKey, string>)[field] = serverFields[field];
    (nextDraft as Record<SchedulingFieldKey, string>)[field] = serverFields[field];
  }

  return {
    ...entry,
    baseline: nextBaseline,
    draft: nextDraft,
    conflicts: {},
  };
}
