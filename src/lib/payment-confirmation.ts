'use client';

export const PENDING_CONSULTATION_STORAGE_KEY = 'rma_pending_consultation';

export interface StoredPendingConsultation {
  consultationId: string;
  reference: string;
  recoveryToken: string;
  paymentData: {
    enabled: boolean;
    requirement: string;
    amountMinor: number;
    amountSar: number;
    currency: string;
    publishableKey: string;
    applePayEnabled: boolean;
    notice?: string;
  };
  serviceTitle?: string;
  lawyerName?: string;
  preferredDate?: string;
}

export interface ConsultationReceiptData {
  reference: string;
  paymentId: string;
  amountSar: number;
  currency: string;
  method: string;
  paidAt?: string | null;
}

export interface ConsultationStatusResult {
  state: 'unpaid' | 'pending' | 'paid' | 'failed' | 'office' | 'waived';
  consultationId: string;
  reference: string;
  amountSar: number;
  currency: string;
  paymentId?: string | null;
  receipt?: ConsultationReceiptData;
  whatsappUrl?: string;
}

export interface ConsultationConfirmClientResult {
  outcome: 'paid' | 'pending' | 'failed' | 'office' | 'waived' | 'unpaid' | 'error';
  httpStatus: number;
  alreadyProcessed?: boolean;
  status?: ConsultationStatusResult;
  error?: string;
}

export interface InvoiceConfirmClientResult {
  outcome: 'paid' | 'pending' | 'failed' | 'unpaid' | 'error';
  httpStatus: number;
  alreadyProcessed?: boolean;
  data?: any;
  error?: string;
}

export function savePendingConsultation(record: StoredPendingConsultation): void {
  try {
    sessionStorage.setItem(PENDING_CONSULTATION_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

export function loadPendingConsultation(consultationId?: string | null): StoredPendingConsultation | null {
  try {
    const raw = sessionStorage.getItem(PENDING_CONSULTATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPendingConsultation;
    if (!parsed?.consultationId || !parsed?.recoveryToken) return null;
    if (consultationId && parsed.consultationId !== consultationId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingConsultation(): void {
  try {
    sessionStorage.removeItem(PENDING_CONSULTATION_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export async function fetchConsultationPaymentStatus(input: {
  consultationId: string;
  recoveryToken: string;
}): Promise<{ ok: boolean; httpStatus: number; status?: ConsultationStatusResult; error?: string }> {
  try {
    const res = await fetch(
      `/api/consultations/${encodeURIComponent(input.consultationId)}/payment-status`,
      {
        method: 'GET',
        headers: {
          'x-recovery-token': input.recoveryToken,
        },
        cache: 'no-store',
      }
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, error: json.error };
    }
    return { ok: true, httpStatus: res.status, status: json.status };
  } catch {
    return { ok: false, httpStatus: 0, error: 'Network error' };
  }
}

export async function verifyConsultationPaymentServer(input: {
  consultationId: string;
  recoveryToken: string;
  paymentId?: string;
}): Promise<ConsultationConfirmClientResult> {
  try {
    const res = await fetch(
      `/api/consultations/${encodeURIComponent(input.consultationId)}/verify-payment`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-recovery-token': input.recoveryToken,
        },
        body: JSON.stringify({
          ...(input.paymentId ? { paymentId: input.paymentId } : {}),
          recoveryToken: input.recoveryToken,
        }),
      }
    );
    const json = await res.json().catch(() => ({}));

    if (res.status === 200 && json.outcome === 'paid') {
      return {
        outcome: 'paid',
        httpStatus: 200,
        alreadyProcessed: Boolean(json.alreadyProcessed),
        status: json.status,
      };
    }

    if (res.status === 200 && (json.outcome === 'office' || json.outcome === 'waived')) {
      return {
        outcome: json.outcome,
        httpStatus: 200,
        status: json.status,
      };
    }

    if (res.status === 202 || json.outcome === 'pending') {
      return {
        outcome: 'pending',
        httpStatus: res.status,
        status: json.status,
      };
    }

    if (res.status === 422 && json.outcome === 'failed') {
      return {
        outcome: 'failed',
        httpStatus: 422,
        status: json.status,
        error: json.error,
      };
    }

    if (res.status >= 500) {
      return {
        outcome: 'pending',
        httpStatus: res.status,
        error: json.error,
      };
    }

    return {
      outcome: 'error',
      httpStatus: res.status,
      error: json.error,
      status: json.status,
    };
  } catch {
    // Network interruption during confirmation must stay unresolved rather than allowing a duplicate payment
    return {
      outcome: 'pending',
      httpStatus: 0,
      error: 'Network interruption while confirming payment status.',
    };
  }
}

export async function verifyInvoicePaymentServer(input: {
  token: string;
  paymentId?: string;
}): Promise<InvoiceConfirmClientResult> {
  try {
    const res = await fetch(`/api/invoices/${encodeURIComponent(input.token)}/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input.paymentId ? { paymentId: input.paymentId } : {}),
    });
    const json = await res.json().catch(() => ({}));

    if (res.status === 200 && (json.outcome === 'paid' || json.data?.status === 'paid')) {
      return {
        outcome: 'paid',
        httpStatus: 200,
        alreadyProcessed: Boolean(json.alreadyProcessed),
        data: json.data,
      };
    }

    if (res.status === 202 || json.outcome === 'pending') {
      return {
        outcome: 'pending',
        httpStatus: res.status,
        data: json.data,
      };
    }

    if (res.status === 422 && json.outcome === 'failed') {
      return {
        outcome: 'failed',
        httpStatus: 422,
        data: json.data,
        error: json.error,
      };
    }

    if (res.status >= 500) {
      return {
        outcome: 'pending',
        httpStatus: res.status,
      };
    }

    return {
      outcome: 'error',
      httpStatus: res.status,
      error: json.error,
      data: json.data,
    };
  } catch {
    return {
      outcome: 'pending',
      httpStatus: 0,
      error: 'Network interruption while checking payment status.',
    };
  }
}
