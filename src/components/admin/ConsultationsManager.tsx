'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  CalendarCheck,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  XCircle,
  AlertCircle,
  Phone,
  MessageCircle,
  User,
  FileText,
  History,
  X,
  Loader2,
  Save,
  RefreshCw,
  CreditCard,
  Building,
} from 'lucide-react';
import { ConsultationRequest, ConsultationStatus } from '@/server/types';
import {
  ConfirmDeleteDialog,
  formatAdminDeleteErrorAr,
} from '@/components/admin/ConfirmDeleteDialog';
import {
  ConsultationDrawerEntry,
  SCHEDULING_FIELD_LABELS_AR,
  SchedulingFieldKey,
  applyScopedSaveToEntry,
  buildScopedSchedulingSave,
  createDrawerEntry,
  formatKsaDateTime,
  formatKsaTimeOnly,
  hasSchedulingChanges,
  hasUnsavedDrawerEdits,
  parseRiyadhInputToUtcIso,
  reconcileEntryWithPoll,
  resolveConflictsWithServer,
  shouldIgnorePollResponse,
} from './consultation-drawer-helpers';

interface LawyerOption {
  id: string;
  name: string;
}

interface ConsultationsManagerProps {
  initialConsultations: ConsultationRequest[];
  lawyers: LawyerOption[];
}

const STATUS_BADGES: Record<
  ConsultationStatus,
  { labelAr: string; labelEn: string; bg: string; text: string; border: string }
> = {
  pending: {
    labelAr: 'قيد الانتظار',
    labelEn: 'Pending',
    bg: 'bg-amber-50',
    text: 'text-amber-800',
    border: 'border-amber-200',
  },
  confirmed: {
    labelAr: 'مؤكّد',
    labelEn: 'Confirmed',
    bg: 'bg-emerald-50',
    text: 'text-emerald-800',
    border: 'border-emerald-200',
  },
  completed: {
    labelAr: 'مكتمل',
    labelEn: 'Completed',
    bg: 'bg-blue-50',
    text: 'text-blue-800',
    border: 'border-blue-200',
  },
  cancelled: {
    labelAr: 'ملغى',
    labelEn: 'Cancelled',
    bg: 'bg-zinc-100',
    text: 'text-zinc-600',
    border: 'border-zinc-200',
  },
};

type PendingNavigation =
  | { type: 'close' }
  | { type: 'switch'; nextRecord: ConsultationRequest };

export function ConsultationsManager({
  initialConsultations,
  lawyers,
}: ConsultationsManagerProps) {
  const sortNewestFirst = (list: ConsultationRequest[]) =>
    [...list].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const [consultations, setConsultations] = useState<ConsultationRequest[]>(() =>
    sortNewestFirst(initialConsultations)
  );
  const [activeTab, setActiveTab] = useState<ConsultationStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [lawyerFilter, setLawyerFilter] = useState('all');

  // Keyed snapshot + baseline + editable draft state by request ID
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [entriesById, setEntriesById] = useState<Record<string, ConsultationDrawerEntry>>({});
  const [pendingNav, setPendingNav] = useState<PendingNavigation | null>(null);

  // Processing state
  const [savingAction, setSavingAction] = useState<'scheduling' | 'note' | 'status' | 'delete' | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [listSuccessMsg, setListSuccessMsg] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ConsultationRequest | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const saving = savingAction !== null;

  // Monotonic sequence counters to guard against stale poll responses overlapping saves
  const seqRef = useRef(0);
  const latestSaveSeqRef = useRef(0);
  const latestAppliedPollSeqRef = useRef(0);
  const inFlightSaveCountRef = useRef(0);
  const deletingRef = useRef(false);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;

  const activeEntry = selectedId ? entriesById[selectedId] || null : null;
  const serverItem = activeEntry?.serverSnapshot || null;
  const schedulingDirty = hasSchedulingChanges(activeEntry);
  const hasAnyUnsavedEdits = hasUnsavedDrawerEdits(activeEntry);

  // Keep state updated if server props change (without resetting open drawer drafts)
  useEffect(() => {
    if (initialConsultations && initialConsultations.length > 0) {
      setConsultations(sortNewestFirst(initialConsultations));
    }
  }, [initialConsultations]);

  // Warn before browser tab reload/navigation if there are unsaved drawer edits
  useEffect(() => {
    if (!hasAnyUnsavedEdits) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasAnyUnsavedEdits]);

  const openFreshDrawer = useCallback((record: ConsultationRequest, previousId?: string | null) => {
    setEntriesById((prev) => {
      const next = { ...prev };
      if (previousId && previousId !== record.id) {
        delete next[previousId];
      }
      next[record.id] = createDrawerEntry(record);
      return next;
    });
    setSelectedId(record.id);
    setPendingNav(null);
  }, []);

  const closeDrawerAndDiscard = useCallback((closingId: string | null) => {
    setSelectedId(null);
    setPendingNav(null);
    if (closingId) {
      setEntriesById((prev) => {
        if (!prev[closingId]) return prev;
        const next = { ...prev };
        delete next[closingId];
        return next;
      });
    }
  }, []);

  const handleRequestSelect = (item: ConsultationRequest) => {
    if (selectedId === item.id) return;
    const latestRecord = consultations.find((c) => c.id === item.id) || item;

    if (selectedId && hasUnsavedDrawerEdits(entriesById[selectedId])) {
      setPendingNav({ type: 'switch', nextRecord: latestRecord });
      return;
    }

    openFreshDrawer(latestRecord, selectedId);
  };

  const handleRequestClose = () => {
    if (!selectedId) return;
    if (hasUnsavedDrawerEdits(entriesById[selectedId])) {
      setPendingNav({ type: 'close' });
      return;
    }
    closeDrawerAndDiscard(selectedId);
  };

  const handleConfirmDiscard = () => {
    if (!pendingNav) return;
    if (pendingNav.type === 'close') {
      closeDrawerAndDiscard(selectedId);
      return;
    }
    const freshNext =
      consultations.find((c) => c.id === pendingNav.nextRecord.id) || pendingNav.nextRecord;
    openFreshDrawer(freshNext, selectedId);
  };

  const handleCancelDiscard = () => {
    setPendingNav(null);
  };

  const updateDraftField = (
    id: string,
    field: SchedulingFieldKey,
    value: string
  ) => {
    setEntriesById((prev) => {
      const current = prev[id];
      if (!current) return prev;
      return {
        ...prev,
        [id]: {
          ...current,
          draft: {
            ...current.draft,
            [field]: value,
          },
        },
      };
    });
  };

  const updateNoteText = (id: string, value: string) => {
    setEntriesById((prev) => {
      const current = prev[id];
      if (!current) return prev;
      return {
        ...prev,
        [id]: {
          ...current,
          noteText: value,
        },
      };
    });
  };

  const setEntryFeedback = (
    id: string,
    feedback: { error: string | null; success: string | null }
  ) => {
    setEntriesById((prev) => {
      const current = prev[id];
      if (!current) return prev;
      return {
        ...prev,
        [id]: {
          ...current,
          feedback,
        },
      };
    });
  };

  const handleResolveConflicts = (id: string) => {
    setEntriesById((prev) => {
      const current = prev[id];
      if (!current) return prev;
      return {
        ...prev,
        [id]: resolveConflictsWithServer(current),
      };
    });
  };

  const refreshList = useCallback(async (showLoading = false) => {
    if (showLoading) setIsRefreshing(true);
    const pollStartSeq = ++seqRef.current;
    try {
      const res = await fetch('/api/admin/consultations', { cache: 'no-store' });
      if (!res.ok) return;

      const data = await res.json();
      const nextList: ConsultationRequest[] = sortNewestFirst(data.consultations || []);

      if (
        shouldIgnorePollResponse(
          pollStartSeq,
          latestSaveSeqRef.current,
          latestAppliedPollSeqRef.current,
          inFlightSaveCountRef.current
        )
      ) {
        return;
      }

      latestAppliedPollSeqRef.current = pollStartSeq;
      setConsultations(nextList);

      setEntriesById((prev) => {
        const currentSelectedId = selectedIdRef.current;
        if (!currentSelectedId || !prev[currentSelectedId]) return prev;
        const incoming = nextList.find((c) => c.id === currentSelectedId);
        if (!incoming) return prev;
        return {
          ...prev,
          [currentSelectedId]: reconcileEntryWithPoll(prev[currentSelectedId], incoming),
        };
      });
    } catch (err) {
      console.error('Failed to reload consultations', err);
    } finally {
      if (showLoading) setIsRefreshing(false);
    }
  }, []);

  // Live polling every 10 seconds and on initial mount
  useEffect(() => {
    refreshList();
    const interval = setInterval(() => {
      refreshList();
    }, 10000);
    return () => clearInterval(interval);
  }, [refreshList]);

  const applyReturnedConsultationToList = (updated: ConsultationRequest) => {
    setConsultations((prev) => {
      const exists = prev.some((c) => c.id === updated.id);
      if (!exists) return sortNewestFirst([updated, ...prev]);
      return sortNewestFirst(prev.map((c) => (c.id === updated.id ? updated : c)));
    });
  };

  const handleSaveScheduling = async () => {
    if (!selectedId || !activeEntry) return;
    const requestId = selectedId;

    const { payload, savedFields, validationError } = buildScopedSchedulingSave(activeEntry);
    if (validationError) {
      setEntryFeedback(requestId, { error: validationError, success: null });
      return;
    }
    if (savedFields.length === 0) {
      return;
    }

    setEntryFeedback(requestId, { error: null, success: null });
    setSavingAction('scheduling');
    inFlightSaveCountRef.current += 1;
    latestSaveSeqRef.current = ++seqRef.current;

    try {
      const res = await fetch(`/api/admin/consultations/${requestId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'فشل حفظ تعديلات الجدولة');
      }

      const savedRecord: ConsultationRequest = data.consultation;
      applyReturnedConsultationToList(savedRecord);
      setEntriesById((prev) => {
        const current = prev[requestId];
        if (!current) return prev;
        const nextEntry = applyScopedSaveToEntry(current, savedRecord, {
          kind: 'scheduling',
          savedFields,
        });
        return {
          ...prev,
          [requestId]: {
            ...nextEntry,
            feedback: {
              error: null,
              success: 'تم حفظ تعديلات التعيين والجدولة بنجاح.',
            },
          },
        };
      });
    } catch (err: any) {
      setEntryFeedback(requestId, {
        error: err.message || 'حدث خطأ أثناء حفظ التعديلات',
        success: null,
      });
    } finally {
      latestSaveSeqRef.current = ++seqRef.current;
      inFlightSaveCountRef.current = Math.max(0, inFlightSaveCountRef.current - 1);
      setSavingAction(null);
    }
  };

  const handleSaveNote = async () => {
    if (!selectedId || !activeEntry) return;
    const requestId = selectedId;
    const trimmedNote = activeEntry.noteText.trim();
    if (!trimmedNote) return;

    setEntryFeedback(requestId, { error: null, success: null });
    setSavingAction('note');
    inFlightSaveCountRef.current += 1;
    latestSaveSeqRef.current = ++seqRef.current;

    try {
      const res = await fetch(`/api/admin/consultations/${requestId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ noteText: trimmedNote }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'فشل حفظ الملاحظة');
      }

      const savedRecord: ConsultationRequest = data.consultation;
      applyReturnedConsultationToList(savedRecord);
      setEntriesById((prev) => {
        const current = prev[requestId];
        if (!current) return prev;
        const nextEntry = applyScopedSaveToEntry(current, savedRecord, { kind: 'note' });
        return {
          ...prev,
          [requestId]: {
            ...nextEntry,
            feedback: {
              error: null,
              success: 'تم حفظ الملاحظة الإجرائية بنجاح.',
            },
          },
        };
      });
    } catch (err: any) {
      setEntryFeedback(requestId, {
        error: err.message || 'حدث خطأ أثناء حفظ الملاحظة',
        success: null,
      });
    } finally {
      latestSaveSeqRef.current = ++seqRef.current;
      inFlightSaveCountRef.current = Math.max(0, inFlightSaveCountRef.current - 1);
      setSavingAction(null);
    }
  };

  const handleStatusChange = async (targetStatus: ConsultationStatus) => {
    if (!selectedId || !activeEntry) return;
    const requestId = selectedId;

    setEntryFeedback(requestId, { error: null, success: null });

    // Preserve explicit Confirm checks for assigned lawyer and valid appointment time
    if (targetStatus === 'confirmed') {
      if (!activeEntry.draft.assignedLawyerId.trim()) {
        setEntryFeedback(requestId, {
          error: 'يجب تعيين المحامي المسؤول قبل تأكيد الموعد.',
          success: null,
        });
        return;
      }
      if (
        !activeEntry.draft.scheduledAt.trim() ||
        !parseRiyadhInputToUtcIso(activeEntry.draft.scheduledAt)
      ) {
        setEntryFeedback(requestId, {
          error: 'يجب تحديد تاريخ وتوقيت الموعد المتفق عليه قبل التأكيد.',
          success: null,
        });
        return;
      }
      if (hasSchedulingChanges(activeEntry)) {
        setEntryFeedback(requestId, {
          error: 'يرجى حفظ تعديلات التعيين والجدولة أولاً عبر زر "حفظ التعديلات" قبل تأكيد الموعد.',
          success: null,
        });
        return;
      }
    }

    setSavingAction('status');
    inFlightSaveCountRef.current += 1;
    latestSaveSeqRef.current = ++seqRef.current;

    try {
      const res = await fetch(`/api/admin/consultations/${requestId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: targetStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'فشل تحديث حالة الطلب');
      }

      const savedRecord: ConsultationRequest = data.consultation;
      applyReturnedConsultationToList(savedRecord);
      setEntriesById((prev) => {
        const current = prev[requestId];
        if (!current) return prev;
        const nextEntry = applyScopedSaveToEntry(current, savedRecord, { kind: 'status' });
        return {
          ...prev,
          [requestId]: {
            ...nextEntry,
            feedback: {
              error: null,
              success: `تم تحديث حالة الاستشارة إلى "${STATUS_BADGES[savedRecord.status].labelAr}" بنجاح.`,
            },
          },
        };
      });
    } catch (err: any) {
      setEntryFeedback(requestId, {
        error: err.message || 'حدث خطأ أثناء تحديث الحالة',
        success: null,
      });
    } finally {
      latestSaveSeqRef.current = ++seqRef.current;
      inFlightSaveCountRef.current = Math.max(0, inFlightSaveCountRef.current - 1);
      setSavingAction(null);
    }
  };

  const openDeleteDialog = (item: ConsultationRequest) => {
    setDeleteError(null);
    setDeleteTarget(item);
  };

  const handleConfirmDeleteConsultation = async () => {
    if (!deleteTarget || deletingRef.current || saving) return;
    const target = deleteTarget;
    deletingRef.current = true;
    setSavingAction('delete');
    setDeleteError(null);
    setEntryFeedback(target.id, { error: null, success: null });
    inFlightSaveCountRef.current += 1;
    latestSaveSeqRef.current = ++seqRef.current;
    try {
      const res = await fetch(`/api/admin/consultations/${target.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const errMsg = formatAdminDeleteErrorAr('طلب الاستشارة', res.status);
        setDeleteError(errMsg);
        setEntryFeedback(target.id, {
          error: errMsg,
          success: null,
        });
        return;
      }

      await refreshList(true);
      setConsultations((prev) => prev.filter((c) => c.id !== target.id));
      setDeleteTarget(null);
      closeDrawerAndDiscard(target.id);
      setListSuccessMsg(`تم حذف طلب الاستشارة ${target.reference} نهائياً.`);
    } catch (err) {
      console.error('Failed to delete consultation', err);
      const errMsg = formatAdminDeleteErrorAr('طلب الاستشارة');
      setDeleteError(errMsg);
      setEntryFeedback(target.id, {
        error: errMsg,
        success: null,
      });
    } finally {
      deletingRef.current = false;
      latestSaveSeqRef.current = ++seqRef.current;
      inFlightSaveCountRef.current = Math.max(0, inFlightSaveCountRef.current - 1);
      setSavingAction(null);
    }
  };

  const formatConflictServerValue = (field: SchedulingFieldKey, rawVal: string): string => {
    if (field === 'assignedLawyerId') {
      if (!rawVal) return 'غير معيّن';
      return lawyers.find((l) => l.id === rawVal)?.name || rawVal;
    }
    if (field === 'scheduledAt') {
      if (!rawVal) return 'غير محدد';
      return rawVal.replace('T', ' ') + ' (Asia/Riyadh)';
    }
    if (field === 'meetingType') {
      if (rawVal === 'online') return 'عن بُعد (Online Video)';
      if (rawVal === 'office') return 'حضوري في مقر الشركة (In-Office)';
      return 'غير محدد';
    }
    return rawVal || 'فارغ';
  };

  // Filtered consultations
  const filteredList = consultations.filter((item) => {
    if (activeTab !== 'all' && item.status !== activeTab) {
      return false;
    }
    if (lawyerFilter !== 'all' && item.assignedLawyerId !== lawyerFilter) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchRef = item.reference.toLowerCase().includes(q);
      const matchName = item.fullName.toLowerCase().includes(q);
      const matchPhone = item.phone.includes(q);
      return matchRef || matchName || matchPhone;
    }
    return true;
  });

  // Status counts
  const counts = {
    all: consultations.length,
    pending: consultations.filter((c) => c.status === 'pending').length,
    confirmed: consultations.filter((c) => c.status === 'confirmed').length,
    completed: consultations.filter((c) => c.status === 'completed').length,
    cancelled: consultations.filter((c) => c.status === 'cancelled').length,
  };

  const activeConflicts = activeEntry
    ? (Object.entries(activeEntry.conflicts) as [SchedulingFieldKey, string][])
    : [];

  return (
    <div className="space-y-6">
      {/* Status Filter Tabs */}
      <div className="flex items-center gap-2 border-b border-border overflow-x-auto pb-px">
        <button
          onClick={() => setActiveTab('all')}
          className={`px-4 py-2.5 text-xs font-bold whitespace-nowrap transition-colors border-b-2 ${
            activeTab === 'all'
              ? 'border-gold text-ink font-bold'
              : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          الكل ({counts.all})
        </button>

        <button
          onClick={() => setActiveTab('pending')}
          className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold whitespace-nowrap transition-colors border-b-2 ${
            activeTab === 'pending'
              ? 'border-amber-500 text-amber-800'
              : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          <Clock className="w-3.5 h-3.5 text-amber-500" />
          <span>قيد الانتظار ({counts.pending})</span>
        </button>

        <button
          onClick={() => setActiveTab('confirmed')}
          className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold whitespace-nowrap transition-colors border-b-2 ${
            activeTab === 'confirmed'
              ? 'border-emerald-600 text-emerald-800'
              : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          <span>مؤكّد ({counts.confirmed})</span>
        </button>

        <button
          onClick={() => setActiveTab('completed')}
          className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold whitespace-nowrap transition-colors border-b-2 ${
            activeTab === 'completed'
              ? 'border-blue-600 text-blue-800'
              : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          <span>مكتمل ({counts.completed})</span>
        </button>

        <button
          onClick={() => setActiveTab('cancelled')}
          className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold whitespace-nowrap transition-colors border-b-2 ${
            activeTab === 'cancelled'
              ? 'border-zinc-500 text-zinc-700'
              : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          <span>ملغى ({counts.cancelled})</span>
        </button>
      </div>

      {/* Search and Filters */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <input
            type="text"
            placeholder="بحث برقم الطلب (CR-...)، اسم العميل، أو الهاتف..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full px-4 py-2 ps-10 bg-surface border border-border rounded-sm text-xs text-ink placeholder-muted/60 focus:outline-none focus:border-gold"
          />
          <Search className="w-4 h-4 text-muted absolute start-3 top-2.5" />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => refreshList(true)}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-surface hover:bg-canvas border border-border rounded-sm text-xs font-semibold text-ink transition-colors disabled:opacity-50"
            title="تحديث البيانات"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-gold ${isRefreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">تحديث</span>
          </button>

          <Filter className="w-4 h-4 text-muted flex-shrink-0" />
          <select
            value={lawyerFilter}
            onChange={(e) => setLawyerFilter(e.target.value)}
            className="px-3 py-2 bg-surface border border-border rounded-sm text-xs text-ink focus:outline-none focus:border-gold cursor-pointer"
          >
            <option value="all">جميع المحامين المسؤولين</option>
            {lawyers.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* List-level confirmation banner (after confirmed deletion closes drawer) */}
      {listSuccessMsg && (
        <div
          role="status"
          className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-sm flex items-center justify-between gap-2 text-xs text-emerald-800"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>{listSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setListSuccessMsg(null)}
            className="text-emerald-700 hover:text-emerald-900 p-0.5"
            aria-label="إغلاق الإشعار"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Consultations List */}
      <div className="bg-surface border border-border rounded-sm shadow-xs overflow-hidden">
        {filteredList.length === 0 ? (
          <div className="p-12 text-center text-muted text-xs space-y-2">
            <CalendarCheck className="w-8 h-8 mx-auto text-muted/60" />
            <p className="font-semibold text-ink">لا توجد طلبات استشارة مطابقة</p>
            <p>جرّب تغيير فلاتر الحالة أو مسح عبارة البحث.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs divide-y divide-border/60">
              <thead className="bg-canvas text-muted font-semibold">
                <tr>
                  <th className="px-4 py-3 text-start">الرقم المرجعي</th>
                  <th className="px-4 py-3 text-start">العميل</th>
                  <th className="px-4 py-3 text-start">الخدمة المطلوبة</th>
                  <th className="px-4 py-3 text-start">المحامي المفضّل / المعيّن</th>
                  <th className="px-4 py-3 text-start">الحالة</th>
                  <th className="px-4 py-3 text-start">سداد الرسوم</th>
                  <th className="px-4 py-3 text-start">تاريخ الموعد</th>
                  <th className="px-4 py-3 text-start">تاريخ الطلب</th>
                  <th className="px-4 py-3 text-end">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {filteredList.map((item) => {
                  const badge = STATUS_BADGES[item.status];
                  const assignedLawyerObj = lawyers.find((l) => l.id === item.assignedLawyerId);

                  return (
                    <tr
                      key={item.id}
                      onClick={() => handleRequestSelect(item)}
                      className={`hover:bg-canvas/60 transition-colors cursor-pointer ${
                        selectedId === item.id ? 'bg-gold/10' : ''
                      }`}
                    >
                      <td className="px-4 py-3.5 font-mono font-bold text-ink" dir="ltr">
                        {item.reference}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-ink">{item.fullName}</div>
                        <div className="text-[11px] text-muted font-mono" dir="ltr">
                          {item.phone}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 max-w-[180px] truncate" title={item.serviceLabelSnapshot.ar}>
                        {item.serviceLabelSnapshot.ar}
                      </td>
                      <td className="px-4 py-3.5">
                        {assignedLawyerObj ? (
                          <span className="font-semibold text-ink flex items-center gap-1">
                            <User className="w-3 h-3 text-gold" />
                            {assignedLawyerObj.name}
                          </span>
                        ) : item.preferredLawyerLabelSnapshot?.ar ? (
                          <span className="text-muted">
                            تفضيل: {item.preferredLawyerLabelSnapshot.ar}
                          </span>
                        ) : (
                          <span className="text-muted/60">لم يُعيّن بعد</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badge.bg} ${badge.text} ${badge.border}`}
                        >
                          {badge.labelAr}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        {item.paymentStatus === 'paid' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <CreditCard className="w-3 h-3 text-emerald-600" />
                            <span>مدفوع ({item.amountMinor ? item.amountMinor / 100 : 500} ر.س)</span>
                          </span>
                        ) : item.paymentMethod === 'office_cash' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            <Building className="w-3 h-3 text-amber-600" />
                            <span>بالمكتب ({item.amountMinor ? item.amountMinor / 100 : 500} ر.س)</span>
                          </span>
                        ) : item.paymentStatus === 'waived' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-zinc-100 text-zinc-600 border border-zinc-200">
                            <span>معفى</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-zinc-50 text-zinc-500 border border-zinc-200">
                            <span>غير مدفوع</span>
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        {item.scheduledAt ? (
                          <span className="font-bold text-emerald-800 font-mono text-xs" dir="ltr">
                            {formatKsaDateTime(item.scheduledAt)}
                          </span>
                        ) : item.preferredDate ? (
                          <span className="text-muted font-mono text-xs" dir="ltr">
                            تفضيل: {item.preferredDate}
                          </span>
                        ) : (
                          <span className="text-muted/50">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-muted font-mono text-xs whitespace-nowrap" dir="ltr">
                        {formatKsaDateTime(item.createdAt)}
                      </td>
                      <td className="px-4 py-3.5 text-end">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRequestSelect(item);
                          }}
                          className="px-2.5 py-1 bg-canvas border border-border rounded text-[11px] font-semibold text-ink hover:border-gold transition-colors"
                        >
                          معاينة
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Review & Triage Drawer Modal */}
      {selectedId && activeEntry && serverItem && (
        <div className="fixed inset-0 z-50 bg-ink/50 backdrop-blur-xs flex justify-end animate-fade-in">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`تفاصيل طلب الاستشارة ${serverItem.reference}`}
            className="w-full max-w-xl bg-surface h-full shadow-2xl flex flex-col justify-between overflow-y-auto border-s border-border animate-slide-left"
          >
            {/* Drawer Header */}
            <div className="p-6 border-b border-border bg-canvas/60 flex items-center justify-between">
              <div>
                <span className="text-[11px] text-muted uppercase font-semibold block">
                  طلب استشارة قانونية
                </span>
                <div className="flex items-center gap-3 mt-1">
                  <h2 className="font-mono font-bold text-xl text-ink" dir="ltr">
                    {serverItem.reference}
                  </h2>
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${STATUS_BADGES[serverItem.status].bg} ${STATUS_BADGES[serverItem.status].text} ${STATUS_BADGES[serverItem.status].border}`}
                  >
                    {STATUS_BADGES[serverItem.status].labelAr}
                  </span>
                </div>
              </div>
              <button
                type="button"
                aria-label="إغلاق النافذة"
                onClick={handleRequestClose}
                className="p-2 text-muted hover:text-ink rounded-full hover:bg-canvas transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Unsaved Edits Navigation Confirmation */}
            {pendingNav && (
              <div
                role="alertdialog"
                aria-modal="true"
                aria-label="تحذير تعديلات غير محفوظة"
                className="mx-6 mt-4 p-4 bg-amber-50 border border-amber-300 rounded-sm space-y-3 text-xs text-amber-950"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">توجد تعديلات غير محفوظة في هذا الطلب</p>
                    <p className="text-amber-900">
                      {pendingNav.type === 'switch'
                        ? `هل تريد تجاهل التعديلات غير المحفوظة والانتقال إلى الطلب ${pendingNav.nextRecord.reference}؟`
                        : 'هل تريد تجاهل التعديلات غير المحفوظة وإغلاق لوحة الطلب؟'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 justify-end">
                  <button
                    type="button"
                    onClick={handleCancelDiscard}
                    className="px-3 py-1.5 bg-surface border border-border rounded text-xs font-semibold text-ink hover:border-gold transition-colors"
                  >
                    البقاء ومواصلة التعديل
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmDiscard}
                    className="px-3 py-1.5 bg-danger text-white rounded text-xs font-bold hover:opacity-90 transition-opacity"
                  >
                    تجاهل التعديلات
                  </button>
                </div>
              </div>
            )}

            {/* Drawer Body */}
            <div className="p-6 space-y-6 flex-1 overflow-y-auto">
              {activeEntry.feedback.error && (
                <div
                  role="alert"
                  className="p-3 bg-danger/10 border border-danger/30 rounded-sm flex items-center gap-2 text-xs text-danger"
                >
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{activeEntry.feedback.error}</span>
                </div>
              )}

              {activeEntry.feedback.success && (
                <div
                  role="status"
                  className="p-3 bg-emerald-50 border border-emerald-200 rounded-sm flex items-center gap-2 text-xs text-emerald-800"
                >
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span>{activeEntry.feedback.success}</span>
                </div>
              )}

              {activeConflicts.length > 0 && (
                <div
                  role="alert"
                  className="p-3.5 bg-amber-50 border border-amber-300 rounded-sm space-y-2 text-xs text-amber-950"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
                    <div className="space-y-1 flex-1">
                      <p className="font-bold">
                        تعارض في البيانات: قام موظف آخر بتعديل الحقول التالية أثناء تحريرك، وتم الاحتفاظ بمسودتك:
                      </p>
                      <ul className="list-disc ps-4 space-y-0.5 text-[11px]">
                        {activeConflicts.map(([field, serverValue]) => (
                          <li key={field}>
                            <span className="font-semibold">{SCHEDULING_FIELD_LABELS_AR[field]}:</span>{' '}
                            <span>القيمة الجديدة على الخادم هي</span>{' '}
                            <span className="font-mono font-semibold" dir="ltr">
                              {formatConflictServerValue(field, serverValue)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleResolveConflicts(selectedId)}
                      className="px-2.5 py-1 bg-surface border border-amber-400 rounded text-[11px] font-semibold text-amber-950 hover:bg-amber-100 transition-colors"
                    >
                      اعتماد قيم الخادم المتعارضة
                    </button>
                  </div>
                </div>
              )}

              {/* Client Profile & Direct Actions */}
              <div className="p-4 bg-canvas rounded-sm border border-border space-y-3">
                <span className="text-xs font-bold text-ink block">بيانات العميل وقنوات التواصل المباشر</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-muted block text-[11px]">الاسم الكامل:</span>
                    <span className="font-semibold text-ink text-sm">{serverItem.fullName}</span>
                  </div>
                  <div>
                    <span className="text-muted block text-[11px]">رقم الواتساب / الهاتف:</span>
                    <span className="font-mono font-semibold text-ink text-sm" dir="ltr">
                      {serverItem.phone}
                    </span>
                  </div>
                </div>

                <div className="pt-2 flex items-center gap-3">
                  <a
                    href={`https://wa.me/${serverItem.phone.replace(/[^\d]/g, '')}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#25D366] text-white text-xs font-bold rounded hover:bg-[#20BA5A] transition-colors"
                  >
                    <MessageCircle className="w-4 h-4 fill-current" />
                    <span>مراسلة عبر واتساب</span>
                  </a>

                  <a
                    href={`tel:${serverItem.phone}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-ink text-white text-xs font-bold rounded hover:bg-signature transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>اتصال هاتفي</span>
                  </a>
                </div>
              </div>

              {/* Consultation Requested Preferences */}
              <div className="p-4 bg-surface rounded-sm border border-border space-y-2 text-xs">
                <span className="font-bold text-ink block">تفاصيل الطلب الأصلية للعميل:</span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-muted block text-[11px]">الخدمة:</span>
                    <span className="font-semibold text-ink">{serverItem.serviceLabelSnapshot.ar}</span>
                  </div>
                  <div>
                    <span className="text-muted block text-[11px]">تفضيل المحامي:</span>
                    <span className="font-semibold text-ink">
                      {serverItem.preferredLawyerLabelSnapshot?.ar || 'لا يوجد تفضيل'}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted block text-[11px]">اليوم المفضّل:</span>
                    <span className="font-semibold text-ink font-mono" dir="ltr">
                      {serverItem.preferredDate || 'لم يحدد'}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted block text-[11px]">لغة الطلب:</span>
                    <span className="font-semibold text-ink uppercase">{serverItem.locale}</span>
                  </div>
                </div>
              </div>

              {/* Payment Management Card (Read-only display) */}
              <div className="p-4 bg-surface border border-border rounded-sm space-y-3">
                <div className="flex items-center justify-between border-b border-border pb-2">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-gold-ink" />
                    <span className="text-xs font-bold text-ink">سجل وسداد رسوم الاستشارة (Payment Record)</span>
                  </div>
                  <span className="text-[11px] font-mono font-bold text-gold-ink">
                    {serverItem.amountMinor ? serverItem.amountMinor / 100 : 500} ر.س
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted block">حالة الدفع:</label>
                    <select
                      disabled
                      value={serverItem.paymentStatus || 'unpaid'}
                      aria-label="حالة الدفع"
                      className="w-full px-2.5 py-1.5 bg-canvas border border-border rounded text-xs text-ink opacity-80 cursor-not-allowed"
                    >
                      <option value="unpaid">غير مدفوع (Unpaid)</option>
                      <option value="paid">مدفوع ومسدد (Paid)</option>
                      <option value="waived">معفى من الرسوم (Waived)</option>
                      <option value="refunded">مسترجع (Refunded)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted block">طريقة السداد:</label>
                    <select
                      disabled
                      value={serverItem.paymentMethod || 'none'}
                      aria-label="طريقة السداد"
                      className="w-full px-2.5 py-1.5 bg-canvas border border-border rounded text-xs text-ink opacity-80 cursor-not-allowed"
                    >
                      <option value="none">-- غير محدد --</option>
                      <option value="mada">مدى إلكتروني (Mada)</option>
                      <option value="creditcard">بطاقة ائتمانية (Visa/MC)</option>
                      <option value="applepay">Apple Pay</option>
                      <option value="office_cash">نقداً بمقر الشركة</option>
                      <option value="office_transfer">تحويل بنكي</option>
                      <option value="waived">إعفاء رسمي</option>
                    </select>
                  </div>
                </div>

                {serverItem.paymentId && (
                  <div className="p-2.5 bg-canvas border border-border rounded text-[11px] font-mono flex items-center justify-between">
                    <span className="text-muted">Moyasar Transaction ID:</span>
                    <span className="font-bold text-ink" dir="ltr">{serverItem.paymentId}</span>
                  </div>
                )}

                {serverItem.paidAt && (
                  <div className="text-[11px] text-muted flex items-center justify-between">
                    <span>تاريخ السداد المسجل:</span>
                    <span className="font-mono" dir="ltr">{formatKsaDateTime(serverItem.paidAt)}</span>
                  </div>
                )}
              </div>

              {/* Appointment Scheduling & Assignment */}
              <div className="p-4 bg-surface border border-gold/40 rounded-sm space-y-4">
                <div className="flex items-center gap-2">
                  <CalendarCheck className="w-4 h-4 text-gold" />
                  <span className="text-xs font-bold text-ink">
                    تعيين المحامي وتثبيت الموعد المتفق عليه (Staff Assignment & Scheduling)
                  </span>
                </div>

                <div className="space-y-3 text-xs">
                  {/* Lawyer assignment */}
                  <div className="space-y-1">
                    <label htmlFor="drawer-assigned-lawyer" className="font-semibold text-ink block">
                      المحامي المسؤول المعيّن <span className="text-danger">*</span>
                    </label>
                    <select
                      id="drawer-assigned-lawyer"
                      value={activeEntry.draft.assignedLawyerId}
                      onChange={(e) => updateDraftField(selectedId, 'assignedLawyerId', e.target.value)}
                      className={`w-full px-3 py-2 bg-canvas border rounded text-xs text-ink focus:outline-none focus:border-gold ${
                        activeEntry.conflicts.assignedLawyerId !== undefined
                          ? 'border-amber-500'
                          : 'border-border'
                      }`}
                    >
                      <option value="">-- اختر المحامي المسؤول --</option>
                      {lawyers.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Scheduled date & time */}
                  <div className="space-y-1">
                    <label htmlFor="drawer-scheduled-at" className="font-semibold text-ink block">
                      تاريخ ووقت الموعد المؤكّد (بتوقيت المملكة Asia/Riyadh) <span className="text-danger">*</span>
                    </label>
                    <input
                      id="drawer-scheduled-at"
                      type="datetime-local"
                      value={activeEntry.draft.scheduledAt}
                      onChange={(e) => updateDraftField(selectedId, 'scheduledAt', e.target.value)}
                      className={`w-full px-3 py-2 bg-canvas border rounded text-xs font-mono text-ink focus:outline-none focus:border-gold ${
                        activeEntry.conflicts.scheduledAt !== undefined
                          ? 'border-amber-500'
                          : 'border-border'
                      }`}
                    />
                  </div>

                  {/* Meeting type */}
                  <div className="space-y-1">
                    <label className="font-semibold text-ink block">نوع الجلسة</label>
                    <div className="flex gap-4">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="meetingType"
                          value="online"
                          checked={activeEntry.draft.meetingType === 'online'}
                          onChange={() => updateDraftField(selectedId, 'meetingType', 'online')}
                        />
                        <span>عن بُعد (Online Video)</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="meetingType"
                          value="office"
                          checked={activeEntry.draft.meetingType === 'office'}
                          onChange={() => updateDraftField(selectedId, 'meetingType', 'office')}
                        />
                        <span>حضوري في مقر الشركة (In-Office)</span>
                      </label>
                    </div>
                  </div>

                  {activeEntry.draft.meetingType === 'online' && (
                    <div className="space-y-1">
                      <label htmlFor="drawer-meeting-link" className="font-semibold text-ink block">
                        رابط الاجتماع (Google Meet / Zoom)
                      </label>
                      <input
                        id="drawer-meeting-link"
                        type="url"
                        placeholder="https://meet.google.com/..."
                        value={activeEntry.draft.meetingLink}
                        onChange={(e) => updateDraftField(selectedId, 'meetingLink', e.target.value)}
                        className={`w-full px-3 py-2 bg-canvas border rounded text-xs font-mono text-ink focus:outline-none focus:border-gold ${
                          activeEntry.conflicts.meetingLink !== undefined
                            ? 'border-amber-500'
                            : 'border-border'
                        }`}
                      />
                    </div>
                  )}

                  {activeEntry.draft.meetingType === 'office' && (
                    <div className="space-y-1">
                      <label htmlFor="drawer-meeting-address" className="font-semibold text-ink block">
                        عنوان المقر أو القاعة
                      </label>
                      <input
                        id="drawer-meeting-address"
                        type="text"
                        placeholder="جدة، برج هيدكوارترز، الدور 46، مكتب 4602"
                        value={activeEntry.draft.meetingAddress}
                        onChange={(e) => updateDraftField(selectedId, 'meetingAddress', e.target.value)}
                        className={`w-full px-3 py-2 bg-canvas border rounded text-xs text-ink focus:outline-none focus:border-gold ${
                          activeEntry.conflicts.meetingAddress !== undefined
                            ? 'border-amber-500'
                            : 'border-border'
                        }`}
                      />
                    </div>
                  )}

                  {/* Scoped Scheduling Save Action */}
                  <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={saving || !schedulingDirty}
                      onClick={handleSaveScheduling}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-signature text-on-dark text-xs font-bold rounded hover:bg-signature/90 transition-colors disabled:opacity-50"
                    >
                      {savingAction === 'scheduling' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>حفظ التعديلات</span>
                    </button>
                    {schedulingDirty && (
                      <span className="text-[11px] font-semibold text-amber-700">
                        تعديلات غير محفوظة
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Status Transition Actions */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-ink block">تحديث حالة الطلب:</span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleStatusChange('confirmed')}
                    className="p-2.5 rounded bg-emerald-700 text-white font-bold hover:bg-emerald-800 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>تأكيد الموعد (Confirm)</span>
                  </button>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleStatusChange('completed')}
                    className="p-2.5 rounded bg-blue-700 text-white font-bold hover:bg-blue-800 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>اكتملت الجلسة (Complete)</span>
                  </button>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleStatusChange('pending')}
                    className="p-2.5 rounded bg-canvas border border-border text-ink font-semibold hover:border-gold transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Clock className="w-4 h-4 text-amber-600" />
                    <span>إرجاع لقيد الانتظار</span>
                  </button>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleStatusChange('cancelled')}
                    className="p-2.5 rounded bg-canvas border border-danger/30 text-danger font-semibold hover:bg-danger/10 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>إلغاء الطلب (Cancel)</span>
                  </button>
                </div>
              </div>

              {/* Internal Notes Section */}
              <div className="space-y-3 pt-4 border-t border-border">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-gold" />
                  <span className="text-xs font-bold text-ink">
                    الملاحظات الإجرائية الداخلية ({serverItem.notes.length})
                  </span>
                </div>

                {serverItem.notes.length > 0 && (
                  <div className="space-y-2 max-h-40 overflow-y-auto">
                    {serverItem.notes.map((n) => (
                      <div key={n.id} className="p-2.5 bg-canvas rounded border border-border/60 text-xs space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-muted">
                          <span className="font-semibold text-ink">{n.authorName}</span>
                          <span dir="ltr">{formatKsaDateTime(n.createdAt)}</span>
                        </div>
                        <p className="text-ink">{n.text}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  <textarea
                    rows={2}
                    placeholder="إضافة ملاحظة إجرائية خاصة بالفريق (لا يراها العميل)..."
                    value={activeEntry.noteText}
                    onChange={(e) => updateNoteText(selectedId, e.target.value)}
                    className="w-full px-3 py-2 bg-canvas border border-border rounded text-xs text-ink placeholder-muted/60 focus:outline-none focus:border-gold"
                  />
                  <button
                    type="button"
                    disabled={saving || !activeEntry.noteText.trim()}
                    onClick={handleSaveNote}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-signature text-on-dark text-xs font-bold rounded hover:bg-signature/90 transition-colors disabled:opacity-50"
                  >
                    {savingAction === 'note' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>حفظ الملاحظة</span>
                  </button>
                </div>
              </div>

              {/* History Audit Trail */}
              {serverItem.history.length > 0 && (
                <div className="space-y-2 pt-4 border-t border-border text-[11px] text-muted">
                  <div className="flex items-center gap-1.5 font-bold text-ink text-xs">
                    <History className="w-3.5 h-3.5 text-gold" />
                    <span>سجل الإجراءات على هذا الطلب:</span>
                  </div>
                  <div className="space-y-1 divide-y divide-border/40">
                    {serverItem.history.map((h) => (
                      <div key={h.id} className="pt-1 flex items-center justify-between">
                        <div>
                          <span className="font-mono text-ink font-semibold">{h.action}</span>
                          <span className="text-muted ms-1">({h.actorEmail})</span>
                        </div>
                        <span dir="ltr">{formatKsaTimeOnly(h.timestamp)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Drawer Footer */}
            <div className="p-4 border-t border-border bg-canvas flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-muted space-y-0.5">
                <div>تاريخ الإرسال: <span dir="ltr" className="font-mono">{formatKsaDateTime(serverItem.createdAt)}</span></div>
                <div>آخر تحديث: <span dir="ltr" className="font-mono">{formatKsaDateTime(serverItem.updatedAt)}</span></div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => openDeleteDialog(serverItem)}
                  className="px-3 py-2 bg-canvas border border-danger/40 text-danger rounded text-xs font-semibold hover:bg-danger/10 transition-colors disabled:opacity-50"
                >
                  حذف السجل
                </button>
                <button
                  type="button"
                  onClick={handleRequestClose}
                  className="px-4 py-2 bg-surface border border-border rounded text-xs font-semibold text-ink hover:border-gold transition-colors"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        title="تأكيد حذف طلب الاستشارة نهائياً"
        description={
          deleteTarget ? (
            <>
              <p>
                هل أنت متأكد من رغبتك في حذف طلب الاستشارة{' '}
                <strong dir="ltr" className="font-mono text-ink font-bold">
                  {deleteTarget.reference}
                </strong>{' '}
                ({deleteTarget.fullName}) نهائياً؟
              </p>
              <p>
                الحذف إجراء نهائي لا يمكن التراجع عنه، وسيتم إزالة السجل بالكامل من قاعدة البيانات.
              </p>
            </>
          ) : null
        }
        error={deleteError}
        deleting={savingAction === 'delete'}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={handleConfirmDeleteConsultation}
      />
    </div>
  );
}
