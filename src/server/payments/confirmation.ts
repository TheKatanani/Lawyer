import 'server-only';
import crypto from 'crypto';
import { revalidatePath } from 'next/cache';
import {
  appendAuditLog,
  getSiteSettingsOrNull,
} from '@/server/db/dal';
import { COLLECTIONS, getDb } from '@/server/db/firestore';
import {
  buildPaymentRequestReceipt,
  classifyMoyasarStatus,
  fetchMoyasarPayment,
  fetchMoyasarPaymentIntentResult,
  findPaidMoyasarPaymentByMetadata,
  isTransientProviderError,
  mapMoyasarPaymentMethod,
  MoyasarOutcome,
  MoyasarPayment,
  PaymentVerificationError,
} from '@/server/payments/moyasar';
import {
  ConsultationRequest,
  PaymentAttemptState,
  PaymentRequest,
  PaymentRequestReceipt,
  SiteSettings,
} from '@/server/types';
import { buildWhatsAppMessage } from '@/server/utils/consultation';

export interface ConsultationReceiptSummary {
  reference: string;
  paymentId: string;
  amountSar: number;
  currency: string;
  method: string;
  paidAt: string | null | undefined;
}

export interface ConsultationPaymentStatusPayload {
  state: 'unpaid' | 'pending' | 'paid' | 'failed' | 'office' | 'waived';
  consultationId: string;
  reference: string;
  amountSar: number;
  currency: string;
  paymentId?: string | null;
  receipt?: ConsultationReceiptSummary;
  whatsappUrl?: string;
}

export interface ConsultationConfirmResult {
  outcome: 'paid' | 'pending' | 'failed' | 'unpaid' | 'office' | 'waived';
  alreadyProcessed?: boolean;
  message: string;
  status: ConsultationPaymentStatusPayload;
}

export interface MinimalInvoicePayload {
  id: string;
  token: string;
  clientName: string;
  serviceCategory: string;
  amountSar: number;
  amountMinor: number;
  currency: string;
  description: string;
  status: PaymentRequest['status'];
  paymentState: 'unpaid' | 'pending' | 'failed' | 'paid';
  pendingPaymentId?: string | null;
  moyasarPaymentId?: string | null;
  paymentMethod?: PaymentRequest['paymentMethod'];
  payerName?: string | null;
  maskedCard?: string;
  paidAt?: string | null;
  receipt?: PaymentRequestReceipt | null;
  createdAt: string;
  expiresAt?: string | null;
  isExpired: boolean;
}

export interface InvoiceConfirmResult {
  outcome: 'paid' | 'pending' | 'failed' | 'unpaid';
  alreadyProcessed?: boolean;
  message: string;
  data: MinimalInvoicePayload;
}

export function deriveConsultationState(
  c: ConsultationRequest
): ConsultationPaymentStatusPayload['state'] {
  if (c.paymentStatus === 'paid') return 'paid';
  if (c.paymentStatus === 'waived') return 'waived';
  if (c.paymentMethod === 'office_cash' || c.paymentAttemptState === 'office') return 'office';
  if (
    c.paymentStatus === 'pending' ||
    c.paymentAttemptState === 'creating' ||
    c.paymentAttemptState === 'pending'
  ) {
    return 'pending';
  }
  if (c.paymentAttemptState === 'failed') return 'failed';
  return 'unpaid';
}

export function buildConsultationWhatsAppUrl(
  consultation: ConsultationRequest,
  settings: SiteSettings | null
): string {
  const destinationWhatsApp =
    settings?.whatsapp || process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || '+966557775504';
  const cleanDestination = destinationWhatsApp.replace(/[^\d]/g, '');
  const isEn = consultation.locale === 'en';
  const serviceName = isEn
    ? consultation.serviceLabelSnapshot?.en || consultation.serviceId
    : consultation.serviceLabelSnapshot?.ar || consultation.serviceId;
  const lawyerLabel = isEn
    ? consultation.preferredLawyerLabelSnapshot?.en || 'No preference'
    : consultation.preferredLawyerLabelSnapshot?.ar || 'لا يوجد تفضيل';

  const messageText = buildWhatsAppMessage({
    reference: consultation.reference,
    fullName: consultation.fullName,
    phone: consultation.phone,
    serviceName,
    preferredLawyer: lawyerLabel,
    preferredDate: consultation.preferredDate || null,
    locale: isEn ? 'en' : 'ar',
  });

  return `https://wa.me/${cleanDestination}?text=${encodeURIComponent(messageText)}`;
}

export function buildMinimalConsultationStatus(
  c: ConsultationRequest,
  settings: SiteSettings | null
): ConsultationPaymentStatusPayload {
  const state = deriveConsultationState(c);
  const amountSar = (c.amountMinor || 0) / 100;
  const currency = (c.currency || settings?.consultationCurrency || 'SAR').toUpperCase();

  const payload: ConsultationPaymentStatusPayload = {
    state,
    consultationId: c.id,
    reference: c.reference,
    amountSar,
    currency,
    ...(state === 'paid' && c.paymentId ? { paymentId: c.paymentId } : {}),
    ...(state === 'pending' && c.pendingPaymentId ? { paymentId: c.pendingPaymentId } : {}),
  };

  if (state === 'paid') {
    payload.receipt = {
      reference: c.reference,
      paymentId: c.paymentId || '',
      amountSar,
      currency,
      method: c.paymentMethod || 'Moyasar',
      paidAt: c.paidAt,
    };
    payload.whatsappUrl = buildConsultationWhatsAppUrl(c, settings);
  } else if (state === 'office' || state === 'waived') {
    payload.whatsappUrl = buildConsultationWhatsAppUrl(c, settings);
  }

  return payload;
}

export function buildMinimalInvoiceData(pr: PaymentRequest): MinimalInvoicePayload {
  const isPaid = pr.status === 'paid';
  const receipt = isPaid ? buildPaymentRequestReceipt(pr) : null;
  const paymentState: MinimalInvoicePayload['paymentState'] = isPaid
    ? 'paid'
    : pr.paymentState === 'creating' || pr.paymentState === 'pending'
    ? 'pending'
    : pr.paymentState === 'failed'
    ? 'failed'
    : 'unpaid';

  return {
    id: pr.id,
    token: pr.token,
    clientName: pr.clientName,
    serviceCategory: pr.serviceCategory,
    amountSar: pr.amountSar,
    amountMinor: pr.amountMinor,
    currency: (pr.currency || receipt?.currency || 'SAR').toUpperCase(),
    description: pr.description,
    status: pr.status,
    paymentState,
    ...(paymentState === 'pending' && pr.pendingPaymentId
      ? { pendingPaymentId: pr.pendingPaymentId }
      : {}),
    ...(isPaid
      ? {
          moyasarPaymentId: pr.moyasarPaymentId,
          paymentMethod: pr.paymentMethod,
          payerName: pr.payerName || receipt?.payerName || pr.clientName,
          maskedCard: pr.maskedCard || receipt?.maskedCard,
          paidAt: pr.paidAt,
          receipt,
        }
      : { receipt: null }),
    createdAt: pr.createdAt,
    expiresAt: pr.expiresAt,
    isExpired: pr.expiresAt ? new Date(pr.expiresAt).getTime() < Date.now() : false,
  };
}

function selectIntentPayment(intentPayments?: MoyasarPayment[] | null): MoyasarPayment | null {
  if (!Array.isArray(intentPayments) || intentPayments.length === 0) return null;
  const settled = intentPayments.find((p) => classifyMoyasarStatus(p.status) === 'paid');
  if (settled) return settled;
  const unresolved = intentPayments.find((p) => classifyMoyasarStatus(p.status) === 'pending');
  if (unresolved) return unresolved;
  return intentPayments[intentPayments.length - 1] || null;
}

export async function verifyMoyasarPaymentBinding(input: {
  payment: MoyasarPayment;
  kind: 'consultation' | 'invoice';
  recordId: string;
  recordTokenOrRef: string;
  storedIntentId?: string | null;
  pendingPaymentId?: string | null;
}): Promise<void> {
  const { payment, kind, recordId, recordTokenOrRef, storedIntentId, pendingPaymentId } = input;
  const meta = payment.metadata || {};

  if (kind === 'consultation') {
    if (meta.requestId || meta.token) {
      throw new PaymentVerificationError(
        'PAYMENT_RECORD_MISMATCH',
        'Payment does not belong to this consultation.',
        422
      );
    }
    if (meta.consultationId && meta.consultationId !== recordId) {
      throw new PaymentVerificationError(
        'PAYMENT_RECORD_MISMATCH',
        'Payment does not belong to this consultation.',
        422
      );
    }
    if (!storedIntentId && meta.consultationId !== recordId) {
      throw new PaymentVerificationError(
        'PAYMENT_RECORD_MISMATCH',
        'Payment cannot be matched to this consultation.',
        422
      );
    }
  } else {
    if (meta.consultationId) {
      throw new PaymentVerificationError(
        'PAYMENT_RECORD_MISMATCH',
        'Payment does not belong to this invoice.',
        422
      );
    }
    if (meta.requestId && meta.requestId !== recordId) {
      throw new PaymentVerificationError(
        'PAYMENT_RECORD_MISMATCH',
        'Payment does not belong to this invoice.',
        422
      );
    }
    if (meta.token && meta.token !== recordTokenOrRef) {
      throw new PaymentVerificationError(
        'PAYMENT_RECORD_MISMATCH',
        'Payment does not belong to this invoice.',
        422
      );
    }
    if (!storedIntentId && meta.token !== recordTokenOrRef && meta.requestId !== recordId) {
      throw new PaymentVerificationError(
        'PAYMENT_RECORD_MISMATCH',
        'Payment cannot be matched to this invoice.',
        422
      );
    }
  }

  if (pendingPaymentId && pendingPaymentId !== payment.id) {
    throw new PaymentVerificationError(
      'PAYMENT_ATTEMPT_MISMATCH',
      'Payment does not match the active payment attempt.',
      422
    );
  }

  const paymentIntentField = (payment as any).payment_intent_id;
  if (storedIntentId && typeof paymentIntentField === 'string' && paymentIntentField !== storedIntentId) {
    throw new PaymentVerificationError(
      'PAYMENT_ATTEMPT_MISMATCH',
      'Payment does not match the active checkout attempt.',
      422
    );
  }

  if (storedIntentId) {
    const intentLookup = await fetchMoyasarPaymentIntentResult(storedIntentId);
    if (intentLookup.transientError) {
      throw new PaymentVerificationError(
        'PROVIDER_UNAVAILABLE',
        'Unable to confirm payment attempt with provider.',
        502
      );
    }
    const intent = intentLookup.intent;
    if (intent) {
      const intentPayments = Array.isArray(intent.payments) ? intent.payments : [];
      if (intentPayments.length > 0 && !intentPayments.some((p) => p.id === payment.id)) {
        throw new PaymentVerificationError(
          'PAYMENT_ATTEMPT_MISMATCH',
          'Payment does not belong to the active checkout attempt.',
          422
        );
      }
      if (intentPayments.length === 0) {
        const metadataMatches =
          kind === 'consultation'
            ? meta.consultationId === recordId
            : meta.token === recordTokenOrRef || meta.requestId === recordId;
        if (!metadataMatches) {
          throw new PaymentVerificationError(
            'PAYMENT_ATTEMPT_MISMATCH',
            'Payment does not belong to the active checkout attempt.',
            422
          );
        }
      }
    }
  }
}

function validateAmountAndCurrency(input: {
  payment: MoyasarPayment;
  kind: 'consultation' | 'invoice';
  expectedMinor: number;
}): void {
  const { payment, kind, expectedMinor } = input;
  if ((payment.currency || '').toUpperCase() !== 'SAR') {
    throw new PaymentVerificationError(
      'INVALID_PAYMENT_CURRENCY',
      'Payment currency mismatch.',
      422
    );
  }
  if (kind === 'invoice' ? payment.amount !== expectedMinor : payment.amount < expectedMinor) {
    throw new PaymentVerificationError(
      'INVALID_PAYMENT_AMOUNT',
      'Payment amount mismatch.',
      422
    );
  }
}

// ---------------------------------------------------------------------------
// Consultation Atomic Checkout Lock, Office Switch Guard & Confirmation
// ---------------------------------------------------------------------------

export type ConsultationCheckoutLockResult =
  | { status: 'locked'; nonce: string; prevAttemptState: PaymentAttemptState; consultation: ConsultationRequest }
  | { status: 'not_found' }
  | { status: 'already_paid'; consultation: ConsultationRequest }
  | { status: 'office_selected'; consultation: ConsultationRequest }
  | { status: 'pending'; consultation: ConsultationRequest; paymentId: string | null };

export async function acquireConsultationCheckoutLock(
  consultationId: string
): Promise<ConsultationCheckoutLockResult> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.consultations).doc(consultationId);

  return await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      return { status: 'not_found' as const };
    }
    const c = snap.data() as ConsultationRequest;
    const state = deriveConsultationState(c);

    if (state === 'paid') {
      return { status: 'already_paid' as const, consultation: c };
    }
    if (state === 'office') {
      return { status: 'office_selected' as const, consultation: c };
    }
    if (state === 'pending') {
      return {
        status: 'pending' as const,
        consultation: c,
        paymentId: c.pendingPaymentId || null,
      };
    }

    const prevAttemptState: PaymentAttemptState = c.paymentAttemptState || 'unpaid';
    const nonce = crypto.randomUUID();
    const updated: ConsultationRequest = {
      ...c,
      paymentStatus: 'pending',
      paymentAttemptState: 'creating',
      checkoutNonce: nonce,
      paymentIntentId: null,
      pendingPaymentId: null,
      updatedAt: new Date().toISOString(),
    };
    tx.set(ref, updated);

    return {
      status: 'locked' as const,
      nonce,
      prevAttemptState,
      consultation: updated,
    };
  });
}

export async function finalizeConsultationCheckoutIntent(
  consultationId: string,
  nonce: string,
  intentId: string
): Promise<void> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.consultations).doc(consultationId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const c = snap.data() as ConsultationRequest;
    if (c.paymentStatus === 'paid' || c.checkoutNonce !== nonce) return;
    tx.set(ref, {
      ...c,
      paymentStatus: 'pending',
      paymentAttemptState: 'pending',
      paymentIntentId: intentId,
      updatedAt: new Date().toISOString(),
    });
  });
}

export async function releaseConsultationCheckoutLock(
  consultationId: string,
  nonce: string,
  prevAttemptState: PaymentAttemptState
): Promise<void> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.consultations).doc(consultationId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const c = snap.data() as ConsultationRequest;
    if (c.paymentStatus === 'paid' || c.checkoutNonce !== nonce || c.paymentIntentId) {
      return;
    }
    tx.set(ref, {
      ...c,
      paymentStatus: 'unpaid',
      paymentAttemptState: prevAttemptState === 'failed' ? 'failed' : 'unpaid',
      checkoutNonce: null,
      updatedAt: new Date().toISOString(),
    });
  });
}

export type ConsultationOfficeResult =
  | { status: 'not_found' }
  | { status: 'already_paid'; consultation: ConsultationRequest }
  | { status: 'pending'; consultation: ConsultationRequest }
  | { status: 'office'; consultation: ConsultationRequest };

export async function selectConsultationOfficePayment(
  consultationId: string
): Promise<ConsultationOfficeResult> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.consultations).doc(consultationId);

  return await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { status: 'not_found' as const };
    const c = snap.data() as ConsultationRequest;
    const state = deriveConsultationState(c);

    if (state === 'paid') {
      return { status: 'already_paid' as const, consultation: c };
    }
    if (state === 'pending') {
      return { status: 'pending' as const, consultation: c };
    }
    if (state === 'office') {
      return { status: 'office' as const, consultation: c };
    }

    const nowIso = new Date().toISOString();
    const updated: ConsultationRequest = {
      ...c,
      paymentStatus: 'unpaid',
      paymentMethod: 'office_cash',
      paymentAttemptState: 'office',
      paymentIntentId: null,
      pendingPaymentId: null,
      checkoutNonce: null,
      updatedAt: nowIso,
      history: [
        ...(Array.isArray(c.history) ? c.history : []),
        {
          id: `H-${Date.now()}`,
          actorEmail: 'client/office',
          action: 'CONSULTATION_CHOSE_PAY_AT_OFFICE',
          details: { note: 'Client opted to pay consultation fee in person at firm office' },
          timestamp: nowIso,
        },
      ],
    };
    tx.set(ref, updated);
    return { status: 'office' as const, consultation: updated };
  });
}

export async function settleConsultationInTransaction(input: {
  consultationId: string;
  payment: MoyasarPayment;
  sourceAction?: 'CONSULTATION_PAYMENT_VERIFIED' | 'CONSULTATION_PAYMENT_SETTLED_VIA_WEBHOOK';
  actorEmail?: string;
}): Promise<{ settledNow: boolean; consultation: ConsultationRequest | null }> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.consultations).doc(input.consultationId);
  const nowIso = new Date().toISOString();
  const mappedMethod = mapMoyasarPaymentMethod(input.payment);
  const method: 'mada' | 'creditcard' | 'applepay' =
    mappedMethod === 'mada' || mappedMethod === 'applepay' ? mappedMethod : 'creditcard';

  const txResult = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      return { settledNow: false, consultation: null as ConsultationRequest | null };
    }
    const c = snap.data() as ConsultationRequest;
    if (c.paymentStatus === 'paid') {
      return { settledNow: false, consultation: c };
    }

    const updated: ConsultationRequest = {
      ...c,
      paymentStatus: 'paid',
      paymentAttemptState: 'paid',
      paymentId: input.payment.id,
      pendingPaymentId: null,
      checkoutNonce: null,
      paymentMethod: method,
      paidAt: input.payment.created_at || nowIso,
      status: 'confirmed',
      updatedAt: nowIso,
      history: [
        ...(Array.isArray(c.history) ? c.history : []),
        {
          id: `H-${Date.now()}`,
          actorEmail: input.actorEmail || 'system/moyasar',
          action: input.sourceAction || 'CONSULTATION_PAYMENT_VERIFIED',
          fromStatus: c.status,
          toStatus: 'confirmed',
          details: {
            paymentId: input.payment.id,
            amount: input.payment.amount / 100,
            currency: input.payment.currency,
          },
          timestamp: nowIso,
        },
      ],
    };

    tx.set(ref, updated);
    return { settledNow: true, consultation: updated };
  });

  if (txResult.settledNow && txResult.consultation) {
    try {
      revalidatePath('/admin/consultations');
      revalidatePath('/admin');
    } catch {
      // Ignore in non-request contexts
    }
    await appendAuditLog({
      id: `AUDIT-${Date.now()}`,
      actorUid: input.sourceAction === 'CONSULTATION_PAYMENT_SETTLED_VIA_WEBHOOK' ? 'moyasar-webhook' : 'moyasar-gateway',
      actorEmail: 'system/moyasar',
      action:
        input.sourceAction === 'CONSULTATION_PAYMENT_SETTLED_VIA_WEBHOOK'
          ? 'CONSULTATION_PAYMENT_SETTLED_VIA_WEBHOOK'
          : 'CONSULTATION_PAYMENT_SETTLED',
      targetType: 'consultationRequest',
      targetId: txResult.consultation.id,
      details: {
        reference: txResult.consultation.reference,
        paymentId: input.payment.id,
        amountSar: input.payment.amount / 100,
        method,
      },
      createdAt: nowIso,
    });
  }

  return txResult;
}

async function markConsultationAttemptState(input: {
  consultationId: string;
  outcome: 'pending' | 'failed';
  paymentId?: string | null;
}): Promise<ConsultationRequest | null> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.consultations).doc(input.consultationId);
  const nowIso = new Date().toISOString();

  return await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const c = snap.data() as ConsultationRequest;
    // Never downgrade a paid consultation
    if (c.paymentStatus === 'paid') {
      return c;
    }

    if (input.outcome === 'pending') {
      const next: ConsultationRequest = {
        ...c,
        paymentStatus: 'pending',
        paymentAttemptState: 'pending',
        ...(input.paymentId && !c.pendingPaymentId ? { pendingPaymentId: input.paymentId } : {}),
        updatedAt: nowIso,
      };
      tx.set(ref, next);
      return next;
    }

    const next: ConsultationRequest = {
      ...c,
      paymentStatus: 'unpaid',
      paymentAttemptState: 'failed',
      ...(input.paymentId ? { lastFailedPaymentId: input.paymentId } : {}),
      pendingPaymentId: null,
      paymentIntentId: null,
      checkoutNonce: null,
      updatedAt: nowIso,
    };
    tx.set(ref, next);
    return next;
  });
}

export async function confirmConsultationPayment(input: {
  consultation: ConsultationRequest;
  paymentIdHint?: string | null;
}): Promise<ConsultationConfirmResult> {
  const settings = await getSiteSettingsOrNull();
  const initialState = deriveConsultationState(input.consultation);

  if (initialState === 'paid') {
    return {
      outcome: 'paid',
      alreadyProcessed: true,
      message: 'Payment already confirmed.',
      status: buildMinimalConsultationStatus(input.consultation, settings),
    };
  }

  if (initialState === 'office') {
    return {
      outcome: 'office',
      message: 'Office payment selected.',
      status: buildMinimalConsultationStatus(input.consultation, settings),
    };
  }

  if (initialState === 'waived') {
    return {
      outcome: 'waived',
      message: 'Online payment is not required.',
      status: buildMinimalConsultationStatus(input.consultation, settings),
    };
  }

  const c = input.consultation;
  const expectedMinor = c.amountMinor || Math.round((settings?.consultationFee || 500) * 100);
  const candidateId = input.paymentIdHint?.trim() || c.pendingPaymentId || null;

  let resolvedPayment: MoyasarPayment | null = null;
  let intentTerminalFailure = false;

  try {
    if (candidateId) {
      const payment = await fetchMoyasarPayment(candidateId);
      await verifyMoyasarPaymentBinding({
        payment,
        kind: 'consultation',
        recordId: c.id,
        recordTokenOrRef: c.reference,
        storedIntentId: c.paymentIntentId,
        pendingPaymentId: c.pendingPaymentId,
      });
      resolvedPayment = payment;
    } else if (c.paymentIntentId) {
      const intentLookup = await fetchMoyasarPaymentIntentResult(c.paymentIntentId);
      if (intentLookup.transientError) {
        const updated = (await markConsultationAttemptState({
          consultationId: c.id,
          outcome: 'pending',
        })) || c;
        return {
          outcome: 'pending',
          message: 'Payment confirmation is still pending.',
          status: buildMinimalConsultationStatus(updated, settings),
        };
      }
      const intent = intentLookup.intent;
      if (intent) {
        const picked = selectIntentPayment(intent.payments);
        if (picked) {
          await verifyMoyasarPaymentBinding({
            payment: picked,
            kind: 'consultation',
            recordId: c.id,
            recordTokenOrRef: c.reference,
            storedIntentId: c.paymentIntentId,
            pendingPaymentId: c.pendingPaymentId,
          });
          resolvedPayment = picked;
        } else if (classifyMoyasarStatus(intent.status) === 'failed') {
          intentTerminalFailure = true;
        }
      }
    }

    if (!resolvedPayment && !intentTerminalFailure) {
      const fallbackPaid = await findPaidMoyasarPaymentByMetadata(
        'consultationId',
        c.id,
        expectedMinor,
        false
      );
      if (fallbackPaid) {
        await verifyMoyasarPaymentBinding({
          payment: fallbackPaid,
          kind: 'consultation',
          recordId: c.id,
          recordTokenOrRef: c.reference,
          storedIntentId: c.paymentIntentId,
          pendingPaymentId: c.pendingPaymentId,
        });
        resolvedPayment = fallbackPaid;
      }
    }
  } catch (err) {
    if (isTransientProviderError(err)) {
      // Do not bind an unverified paymentIdHint onto pendingPaymentId on transient lookup errors
      const updated = (await markConsultationAttemptState({
        consultationId: c.id,
        outcome: 'pending',
      })) || c;
      return {
        outcome: 'pending',
        message: 'Payment confirmation is pending verification.',
        status: buildMinimalConsultationStatus(updated, settings),
      };
    }
    throw err;
  }

  if (!resolvedPayment) {
    if (intentTerminalFailure) {
      const updated = (await markConsultationAttemptState({
        consultationId: c.id,
        outcome: 'failed',
      })) || c;
      return {
        outcome: 'failed',
        message: 'Payment was not completed.',
        status: buildMinimalConsultationStatus(updated, settings),
      };
    }

    if (initialState === 'pending') {
      return {
        outcome: 'pending',
        message: 'Payment confirmation is still pending.',
        status: buildMinimalConsultationStatus(c, settings),
      };
    }

    if (initialState === 'failed') {
      return {
        outcome: 'failed',
        message: 'Previous payment attempt failed.',
        status: buildMinimalConsultationStatus(c, settings),
      };
    }

    return {
      outcome: 'unpaid',
      message: 'No payment attempt found.',
      status: buildMinimalConsultationStatus(c, settings),
    };
  }

  const outcome: MoyasarOutcome = classifyMoyasarStatus(resolvedPayment.status);

  if (outcome === 'paid') {
    validateAmountAndCurrency({
      payment: resolvedPayment,
      kind: 'consultation',
      expectedMinor,
    });
    const settled = await settleConsultationInTransaction({
      consultationId: c.id,
      payment: resolvedPayment,
      sourceAction: 'CONSULTATION_PAYMENT_VERIFIED',
    });
    const finalRecord = settled.consultation || c;
    return {
      outcome: 'paid',
      alreadyProcessed: !settled.settledNow,
      message: 'Payment confirmed.',
      status: buildMinimalConsultationStatus(finalRecord, settings),
    };
  }

  if (outcome === 'pending') {
    const updated = (await markConsultationAttemptState({
      consultationId: c.id,
      outcome: 'pending',
      paymentId: resolvedPayment.id,
    })) || c;
    const status = buildMinimalConsultationStatus(updated, settings);
    return {
      outcome: status.state === 'paid' ? 'paid' : 'pending',
      alreadyProcessed: status.state === 'paid',
      message:
        status.state === 'paid'
          ? 'Payment already confirmed.'
          : 'Payment confirmation is pending.',
      status,
    };
  }

  const updated = (await markConsultationAttemptState({
    consultationId: c.id,
    outcome: 'failed',
    paymentId: resolvedPayment.id,
  })) || c;
  const status = buildMinimalConsultationStatus(updated, settings);
  return {
    outcome: status.state === 'paid' ? 'paid' : 'failed',
    alreadyProcessed: status.state === 'paid',
    message:
      status.state === 'paid'
        ? 'Payment already confirmed.'
        : 'Payment could not be completed.',
    status,
  };
}

// ---------------------------------------------------------------------------
// Invoice Atomic Checkout Lock & Confirmation
// ---------------------------------------------------------------------------

export type InvoiceCheckoutLockResult =
  | { status: 'locked'; nonce: string; prevState: 'unpaid' | 'failed'; pr: PaymentRequest }
  | { status: 'already_paid'; pr: PaymentRequest }
  | { status: 'cancelled'; pr: PaymentRequest }
  | { status: 'expired'; pr: PaymentRequest }
  | { status: 'pending'; pr: PaymentRequest; paymentId: string | null };

export async function acquireInvoiceCheckoutLock(
  seedPr: PaymentRequest
): Promise<InvoiceCheckoutLockResult> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.paymentRequests).doc(seedPr.id);

  return await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const pr = snap.exists ? (snap.data() as PaymentRequest) : seedPr;

    if (pr.status === 'paid') {
      return { status: 'already_paid' as const, pr };
    }
    if (pr.status === 'cancelled') {
      return { status: 'cancelled' as const, pr };
    }
    if (pr.expiresAt && new Date(pr.expiresAt).getTime() < Date.now()) {
      return { status: 'expired' as const, pr };
    }
    if (pr.paymentState === 'creating' || pr.paymentState === 'pending') {
      return {
        status: 'pending' as const,
        pr,
        paymentId: pr.pendingPaymentId || null,
      };
    }

    const prevState: 'unpaid' | 'failed' = pr.paymentState === 'failed' ? 'failed' : 'unpaid';
    const nonce = crypto.randomUUID();
    const updated: PaymentRequest = {
      ...pr,
      paymentState: 'creating',
      checkoutNonce: nonce,
      paymentIntentId: null,
      pendingPaymentId: null,
    };
    tx.set(ref, updated);
    return { status: 'locked' as const, nonce, prevState, pr: updated };
  });
}

export async function finalizeInvoiceCheckoutIntent(
  requestId: string,
  nonce: string,
  intentId: string
): Promise<void> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.paymentRequests).doc(requestId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const pr = snap.data() as PaymentRequest;
    if (pr.status === 'paid' || pr.checkoutNonce !== nonce) return;
    tx.set(ref, {
      ...pr,
      paymentState: 'pending',
      paymentIntentId: intentId,
    });
  });
}

export async function releaseInvoiceCheckoutLock(
  requestId: string,
  nonce: string,
  prevState: 'unpaid' | 'failed'
): Promise<void> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.paymentRequests).doc(requestId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const pr = snap.data() as PaymentRequest;
    if (pr.status === 'paid' || pr.checkoutNonce !== nonce || pr.paymentIntentId) {
      return;
    }
    tx.set(ref, {
      ...pr,
      paymentState: prevState,
      checkoutNonce: null,
    });
  });
}

export async function settleInvoiceInTransaction(input: {
  seedPr: PaymentRequest;
  payment: MoyasarPayment;
}): Promise<{ settledNow: boolean; pr: PaymentRequest }> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.paymentRequests).doc(input.seedPr.id);
  const nowIso = new Date().toISOString();
  const method = mapMoyasarPaymentMethod(input.payment);

  const txResult = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const pr = snap.exists ? (snap.data() as PaymentRequest) : { ...input.seedPr };

    if (pr.status === 'paid') {
      return { settledNow: false, pr };
    }

    const maskedCard = input.payment.source?.number
      ? `•••• •••• •••• ${input.payment.source.number.slice(-4)}`
      : pr.maskedCard;
    const paidAt = pr.paidAt || input.payment.created_at || nowIso;
    const payerName = pr.payerName || input.payment.source?.name?.trim() || pr.clientName;
    const currency = (input.payment.currency || pr.currency || 'SAR').toUpperCase();

    const updated: PaymentRequest = {
      ...pr,
      status: 'paid',
      paymentState: 'paid',
      currency,
      moyasarPaymentId: pr.moyasarPaymentId || input.payment.id,
      pendingPaymentId: null,
      checkoutNonce: null,
      paymentMethod: pr.paymentMethod || method,
      payerName,
      maskedCard,
      paidAt,
      receipt: pr.receipt || {
        reference: pr.id,
        moyasarPaymentId: input.payment.id,
        amountSar: pr.amountSar,
        amountMinor: pr.amountMinor,
        currency,
        paidAt,
        payerName,
        paymentMethod: method,
        maskedCard,
      },
    };

    tx.set(ref, updated);
    return { settledNow: true, pr: updated };
  });

  if (txResult.settledNow) {
    try {
      revalidatePath('/admin/invoices');
      revalidatePath(`/ar/pay/${txResult.pr.token}`);
      revalidatePath(`/en/pay/${txResult.pr.token}`);
    } catch {
      // Ignore in non-request contexts
    }
  }

  return txResult;
}

async function markInvoiceAttemptState(input: {
  seedPr: PaymentRequest;
  outcome: 'pending' | 'failed';
  paymentId?: string | null;
}): Promise<PaymentRequest> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.paymentRequests).doc(input.seedPr.id);

  return await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const pr = snap.exists ? (snap.data() as PaymentRequest) : { ...input.seedPr };
    // Never downgrade a paid invoice
    if (pr.status === 'paid') {
      return pr;
    }

    if (input.outcome === 'pending') {
      const next: PaymentRequest = {
        ...pr,
        paymentState: 'pending',
        ...(input.paymentId && !pr.pendingPaymentId ? { pendingPaymentId: input.paymentId } : {}),
      };
      tx.set(ref, next);
      return next;
    }

    const next: PaymentRequest = {
      ...pr,
      paymentState: 'failed',
      ...(input.paymentId ? { lastFailedPaymentId: input.paymentId } : {}),
      pendingPaymentId: null,
      paymentIntentId: null,
      checkoutNonce: null,
    };
    tx.set(ref, next);
    return next;
  });
}

export async function confirmInvoicePayment(input: {
  pr: PaymentRequest;
  paymentIdHint?: string | null;
}): Promise<InvoiceConfirmResult> {
  const pr = input.pr;
  if (pr.status === 'paid') {
    return {
      outcome: 'paid',
      alreadyProcessed: true,
      message: 'تم التحقق من السداد بنجاح مسبقاً',
      data: buildMinimalInvoiceData(pr),
    };
  }

  const candidateId = input.paymentIdHint?.trim() || pr.pendingPaymentId || null;
  let resolvedPayment: MoyasarPayment | null = null;
  let intentTerminalFailure = false;

  try {
    if (candidateId) {
      const payment = await fetchMoyasarPayment(candidateId);
      await verifyMoyasarPaymentBinding({
        payment,
        kind: 'invoice',
        recordId: pr.id,
        recordTokenOrRef: pr.token,
        storedIntentId: pr.paymentIntentId,
        pendingPaymentId: pr.pendingPaymentId,
      });
      resolvedPayment = payment;
    } else if (pr.paymentIntentId) {
      const intentLookup = await fetchMoyasarPaymentIntentResult(pr.paymentIntentId);
      if (intentLookup.transientError) {
        const updated = await markInvoiceAttemptState({
          seedPr: pr,
          outcome: 'pending',
        });
        return {
          outcome: 'pending',
          message: 'عملية السداد قيد المراجعة والتحقق.',
          data: buildMinimalInvoiceData(updated),
        };
      }
      const intent = intentLookup.intent;
      if (intent) {
        const picked = selectIntentPayment(intent.payments);
        if (picked) {
          await verifyMoyasarPaymentBinding({
            payment: picked,
            kind: 'invoice',
            recordId: pr.id,
            recordTokenOrRef: pr.token,
            storedIntentId: pr.paymentIntentId,
            pendingPaymentId: pr.pendingPaymentId,
          });
          resolvedPayment = picked;
        } else if (classifyMoyasarStatus(intent.status) === 'failed') {
          intentTerminalFailure = true;
        }
      }
    }

    if (!resolvedPayment && !intentTerminalFailure) {
      const fallbackPaid = await findPaidMoyasarPaymentByMetadata(
        'token',
        pr.token,
        pr.amountMinor,
        true
      );
      if (fallbackPaid) {
        await verifyMoyasarPaymentBinding({
          payment: fallbackPaid,
          kind: 'invoice',
          recordId: pr.id,
          recordTokenOrRef: pr.token,
          storedIntentId: pr.paymentIntentId,
          pendingPaymentId: pr.pendingPaymentId,
        });
        resolvedPayment = fallbackPaid;
      }
    }
  } catch (err) {
    if (isTransientProviderError(err)) {
      // Do not bind an unverified paymentIdHint onto pendingPaymentId on transient lookup errors
      const updated = await markInvoiceAttemptState({
        seedPr: pr,
        outcome: 'pending',
      });
      return {
        outcome: 'pending',
        message: 'عملية السداد قيد التحقق لدى مزود الدفع.',
        data: buildMinimalInvoiceData(updated),
      };
    }
    throw err;
  }

  if (!resolvedPayment) {
    if (intentTerminalFailure) {
      const updated = await markInvoiceAttemptState({
        seedPr: pr,
        outcome: 'failed',
      });
      return {
        outcome: 'failed',
        message: 'لم تكتمل عملية السداد.',
        data: buildMinimalInvoiceData(updated),
      };
    }
    if (pr.paymentState === 'pending' || pr.paymentState === 'creating') {
      return {
        outcome: 'pending',
        message: 'عملية السداد قيد التحقق.',
        data: buildMinimalInvoiceData(pr),
      };
    }
    if (pr.paymentState === 'failed') {
      return {
        outcome: 'failed',
        message: 'لم تكتمل عملية السداد السابقة.',
        data: buildMinimalInvoiceData(pr),
      };
    }
    return {
      outcome: 'unpaid',
      message: 'بانتظار السداد.',
      data: buildMinimalInvoiceData(pr),
    };
  }

  const outcome = classifyMoyasarStatus(resolvedPayment.status);

  if (outcome === 'paid') {
    validateAmountAndCurrency({
      payment: resolvedPayment,
      kind: 'invoice',
      expectedMinor: pr.amountMinor,
    });
    const settled = await settleInvoiceInTransaction({
      seedPr: pr,
      payment: resolvedPayment,
    });
    return {
      outcome: 'paid',
      alreadyProcessed: !settled.settledNow,
      message: 'تم تأكيد السداد وإصدار إيصال الاستلام بنجاح',
      data: buildMinimalInvoiceData(settled.pr),
    };
  }

  if (outcome === 'pending') {
    const updated = await markInvoiceAttemptState({
      seedPr: pr,
      outcome: 'pending',
      paymentId: resolvedPayment.id,
    });
    const payload = buildMinimalInvoiceData(updated);
    return {
      outcome: payload.status === 'paid' ? 'paid' : 'pending',
      alreadyProcessed: payload.status === 'paid',
      message:
        payload.status === 'paid'
          ? 'تم التحقق من السداد بنجاح مسبقاً'
          : 'عملية السداد قيد التحقق ولم تتأكد بعد.',
      data: payload,
    };
  }

  const updated = await markInvoiceAttemptState({
    seedPr: pr,
    outcome: 'failed',
    paymentId: resolvedPayment.id,
  });
  const payload = buildMinimalInvoiceData(updated);
  return {
    outcome: payload.status === 'paid' ? 'paid' : 'failed',
    alreadyProcessed: payload.status === 'paid',
    message:
      payload.status === 'paid'
        ? 'تم التحقق من السداد بنجاح مسبقاً'
        : 'لم تكتمل عملية السداد. يمكنك إعادة المحاولة.',
    data: payload,
  };
}
