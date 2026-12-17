'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'next/navigation';
import { applePayOptions, MoyasarForm } from '@/components/payment/MoyasarForm';
import {
  clearPendingConsultation,
  ConsultationConfirmClientResult,
  fetchConsultationPaymentStatus,
  loadPendingConsultation,
  savePendingConsultation,
  verifyConsultationPaymentServer,
} from '@/lib/payment-confirmation';
import {
  MessageCircle,
  Calendar,
  User,
  Phone,
  Briefcase,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertCircle,
  Copy,
  Clock,
  ShieldCheck,
  Loader2,
  CreditCard,
  Building,
  Lock,
  Search,
  X,
  Check,
  RefreshCw,
} from 'lucide-react';

interface ServiceOption {
  id: string;
  slug: string;
  title: string;
}

interface LawyerOption {
  id: string;
  slug: string;
  name: string;
  title: string;
}

interface ConsultationFormProps {
  locale: string;
  services: ServiceOption[];
  lawyers: LawyerOption[];
  paymentsEnabled?: boolean;
  messages: {
    title: string;
    explanation: string;
    fullName: string;
    fullNamePlaceholder: string;
    phone: string;
    phonePlaceholder: string;
    service: string;
    generalService: string;
    optionalSection: string;
    lawyer: string;
    defaultLawyer: string;
    preferredDay: string;
    submit: string;
    saving: string;
    belowButton: string;
    savedHeading: string;
    savedMessage: string;
    fallbackAction: string;
    failure: string;
    referenceLabel: string;
    privacyNotice: string;
  };
}

const COUNTRY_CODES = [
  { code: '+966', flag: '🇸🇦', nameAr: 'السعودية', nameEn: 'Saudi Arabia' },
  { code: '+971', flag: '🇦🇪', nameAr: 'الإمارات', nameEn: 'UAE' },
  { code: '+965', flag: '🇰🇼', nameAr: 'الكويت', nameEn: 'Kuwait' },
  { code: '+974', flag: '🇶🇦', nameAr: 'قطر', nameEn: 'Qatar' },
  { code: '+973', flag: '🇧🇭', nameAr: 'البحرين', nameEn: 'Bahrain' },
  { code: '+968', flag: '🇴🇲', nameAr: 'عُمان', nameEn: 'Oman' },
  { code: '+20', flag: '🇪🇬', nameAr: 'مصر', nameEn: 'Egypt' },
  { code: '+962', flag: '🇯🇴', nameAr: 'الأردن', nameEn: 'Jordan' },
  { code: '+44', flag: '🇬🇧', nameAr: 'المملكة المتحدة', nameEn: 'UK' },
  { code: '+1', flag: '🇺🇸', nameAr: 'الولايات المتحدة', nameEn: 'USA' },
];

function normalizeServiceSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .trim();
}

export function ConsultationForm({
  locale,
  services,
  lawyers,
  messages,
}: ConsultationFormProps) {
  const searchParams = useSearchParams();
  const isAr = locale === 'ar';

  // Form states
  const [fullName, setFullName] = useState('');
  const [countryCode, setCountryCode] = useState('+966');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [selectedService, setSelectedService] = useState('general');
  const [selectedLawyer, setSelectedLawyer] = useState('no_preference');
  const [preferredDate, setPreferredDate] = useState('');
  const [isOptionalOpen, setIsOptionalOpen] = useState(false);
  const [botField, setBotField] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');

  // UI state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<string | null>(null);
  const [savedData, setSavedData] = useState<{
    reference: string;
    whatsappUrl: string;
    paid?: boolean;
    payAtOffice?: boolean;
    paymentId?: string;
    amountSar?: number;
    method?: string;
  } | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  // Moyasar Payment Step State
  const [paymentStep, setPaymentStep] = useState(false);
  const [paymentData, setPaymentData] = useState<any>(null);
  const [consultationResult, setConsultationResult] = useState<any>(null);
  const [selectedPaymentMode, setSelectedPaymentMode] = useState<'online' | 'office'>('online');
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const [paymentConfirmationPending, setPaymentConfirmationPending] = useState(false);
  const [pendingPaymentId, setPendingPaymentId] = useState<string | null>(null);
  const [formAttemptKey, setFormAttemptKey] = useState(0);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  // Custom Country Code dropdown state & date input ref
  const [countryOpen, setCountryOpen] = useState(false);
  const countryDropdownRef = useRef<HTMLDivElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);

  // Mobile Legal Service searchable bottom sheet state & refs
  const [serviceSheetOpen, setServiceSheetOpen] = useState(false);
  const [serviceSearch, setServiceSearch] = useState('');
  const [sheetViewport, setSheetViewport] = useState<{ top: number; height: number } | null>(null);
  const serviceTriggerRef = useRef<HTMLButtonElement>(null);
  const serviceSheetRef = useRef<HTMLDivElement>(null);
  const serviceListRef = useRef<HTMLDivElement>(null);

  const serviceOptions = useMemo(
    () => [
      { id: 'general', title: messages.generalService, optionText: `• ${messages.generalService}` },
      ...services.map((s) => ({ id: s.id, title: s.title, optionText: s.title })),
    ],
    [messages.generalService, services]
  );

  const activeServiceOption =
    serviceOptions.find((option) => option.id === selectedService) || serviceOptions[0];

  const filteredServiceOptions = useMemo(() => {
    const query = normalizeServiceSearchText(serviceSearch);
    if (!query) return serviceOptions;
    return serviceOptions.filter((option) =>
      normalizeServiceSearchText(option.title).includes(query)
    );
  }, [serviceOptions, serviceSearch]);

  const closeServiceSheet = (restoreFocus = true) => {
    setServiceSheetOpen(false);
    setServiceSearch('');
    setSheetViewport(null);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        serviceTriggerRef.current?.focus();
      });
    }
  };

  const handleSelectServiceOption = (serviceId: string) => {
    setSelectedService(serviceId);
    closeServiceSheet(true);
  };

  // Manage mobile Legal Service sheet scroll lock, Escape/Tab focus trap, visual viewport, and desktop resize close
  useEffect(() => {
    if (!serviceSheetOpen) return;

    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    const updateViewport = () => {
      const vv = window.visualViewport;
      if (vv) {
        setSheetViewport({ top: vv.offsetTop, height: vv.height });
      } else {
        setSheetViewport(null);
      }
    };

    updateViewport();
    window.visualViewport?.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('scroll', updateViewport);

    const desktopMedia = window.matchMedia('(min-width: 768px)');
    const handleMediaChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setServiceSheetOpen(false);
        setServiceSearch('');
        setSheetViewport(null);
      }
    };
    if (desktopMedia.matches) {
      setServiceSheetOpen(false);
      setServiceSearch('');
      setSheetViewport(null);
    } else {
      desktopMedia.addEventListener('change', handleMediaChange);
    }

    // Move initial focus to the dialog container so focus stays inside without opening the mobile keyboard
    const rafId = requestAnimationFrame(() => {
      serviceSheetRef.current?.focus({ preventScroll: true });
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeServiceSheet(true);
        return;
      }

      if (event.key !== 'Tab') return;
      const sheetEl = serviceSheetRef.current;
      if (!sheetEl) return;

      const focusables = Array.from(
        sheetEl.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);

      if (focusables.length === 0) {
        event.preventDefault();
        sheetEl.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (!active || !sheetEl.contains(active) || active === sheetEl) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }

      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelAnimationFrame(rafId);
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('scroll', updateViewport);
      desktopMedia.removeEventListener('change', handleMediaChange);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [serviceSheetOpen]);

  // Close country dropdown on outside click or Escape
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        countryDropdownRef.current &&
        !countryDropdownRef.current.contains(event.target as Node)
      ) {
        setCountryOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setCountryOpen(false);
      }
    }

    if (countryOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [countryOpen]);

  const activeCountry =
    COUNTRY_CODES.find((c) => c.code === countryCode) || COUNTRY_CODES[0];

  // Today in YYYY-MM-DD for date-picker min constraint
  const [minDate, setMinDate] = useState('');

  useEffect(() => {
    // Generate an idempotency key on mount
    setIdempotencyKey(`IDEMP-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`);

    // Determine current date in KSA
    const now = new Date();
    const ksaToday = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Riyadh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    setMinDate(ksaToday);

    // Parse preselection from URL parameters
    const paramService = searchParams.get('service');
    if (paramService) {
      const matched = services.find(
        (s) => s.id === paramService || s.slug === paramService
      );
      if (matched) {
        setSelectedService(matched.id);
      }
    }

    const paramLawyer = searchParams.get('lawyer');
    if (paramLawyer) {
      const matched = lawyers.find(
        (l) => l.id === paramLawyer || l.slug === paramLawyer
      );
      if (matched) {
        setSelectedLawyer(matched.id);
        setIsOptionalOpen(true); // Automatically expand optional section if preselected
      }
    }
  }, [searchParams, services, lawyers]);

  const applyConfirmationOutcome = useCallback(
    (
      res: ConsultationConfirmClientResult,
      activeResult: { consultationId: string; reference: string },
      activePaymentData: { amountSar: number }
    ) => {
      if (res.status?.paymentId) {
        setPendingPaymentId(res.status.paymentId);
      }

      if (res.outcome === 'paid' && res.status?.receipt) {
        setSavedData({
          reference: res.status.reference || activeResult.reference,
          whatsappUrl: res.status.whatsappUrl || '',
          paid: true,
          paymentId: res.status.receipt.paymentId,
          amountSar: res.status.receipt.amountSar ?? activePaymentData.amountSar,
          method: res.status.receipt.method || 'Moyasar',
        });
        setPaymentConfirmationPending(false);
        setPaymentProcessing(false);
        setPaymentStep(false);
        clearPendingConsultation();
        return;
      }

      if (res.outcome === 'office' || res.outcome === 'waived') {
        setSavedData({
          reference: res.status?.reference || activeResult.reference,
          whatsappUrl: res.status?.whatsappUrl || '',
          paid: false,
          payAtOffice: res.outcome === 'office',
          amountSar: res.status?.amountSar ?? activePaymentData.amountSar,
        });
        setPaymentConfirmationPending(false);
        setPaymentProcessing(false);
        setPaymentStep(false);
        clearPendingConsultation();
        return;
      }

      if (res.outcome === 'pending') {
        setPaymentConfirmationPending(true);
        setPaymentProcessing(false);
        setSelectedPaymentMode('online');
        setPaymentError(null);
        return;
      }

      if (res.outcome === 'failed') {
        setPaymentConfirmationPending(false);
        setPaymentProcessing(false);
        setPendingPaymentId(null);
        setFormAttemptKey((k) => k + 1);
        setPaymentError(
          isAr
            ? 'تعذر إتمام عملية السداد. يمكنك مراجعة بيانات البطاقة والمحاولة مرة أخرى.'
            : 'Payment could not be completed. Please review your card details and try again.'
        );
        return;
      }

      // Unexpected error / mismatch: keep blocked if server reports pending
      setPaymentProcessing(false);
      if (res.status?.state === 'pending') {
        setPaymentConfirmationPending(true);
        setSelectedPaymentMode('online');
      } else {
        setPaymentConfirmationPending(false);
        setPaymentError(
          isAr ? 'تعذر التحقق من عملية السداد. يرجى المحاولة لاحقاً.' : 'Unable to verify payment status.'
        );
      }
    },
    [isAr]
  );

  // Recover active consultation payment status after refresh or redirect return
  useEffect(() => {
    if (savedData || consultationResult) return;
    const paramConsultation = searchParams.get('consultation');
    const stored = loadPendingConsultation(paramConsultation);
    if (!stored) return;

    let cancelled = false;
    (async () => {
      const statusRes = await fetchConsultationPaymentStatus({
        consultationId: stored.consultationId,
        recoveryToken: stored.recoveryToken,
      });
      if (cancelled || !statusRes.ok || !statusRes.status) {
        if (statusRes.httpStatus === 401 || statusRes.httpStatus === 403 || statusRes.httpStatus === 404) {
          clearPendingConsultation();
        }
        return;
      }

      const st = statusRes.status;
      setConsultationResult({
        consultationId: stored.consultationId,
        reference: st.reference || stored.reference,
        recoveryToken: stored.recoveryToken,
        payment: stored.paymentData,
      });
      setPaymentData(stored.paymentData);

      if (st.state === 'paid' && st.receipt) {
        setSavedData({
          reference: st.reference,
          whatsappUrl: st.whatsappUrl || '',
          paid: true,
          paymentId: st.receipt.paymentId,
          amountSar: st.receipt.amountSar,
          method: st.receipt.method,
        });
        setPaymentStep(false);
        clearPendingConsultation();
        return;
      }

      if (st.state === 'office' || st.state === 'waived') {
        setSavedData({
          reference: st.reference,
          whatsappUrl: st.whatsappUrl || '',
          paid: false,
          payAtOffice: st.state === 'office',
          amountSar: st.amountSar,
        });
        setPaymentStep(false);
        clearPendingConsultation();
        return;
      }

      setPaymentStep(true);
      if (st.state === 'pending') {
        setPaymentConfirmationPending(true);
        setPendingPaymentId(st.paymentId || null);
        setSelectedPaymentMode('online');
        setPaymentError(null);
      } else if (st.state === 'failed') {
        setPaymentConfirmationPending(false);
        setPendingPaymentId(null);
        setFormAttemptKey((k) => k + 1);
        setPaymentError(
          isAr
            ? 'لم تكتمل محاولة السداد السابقة. يمكنك إعادة المحاولة الآن.'
            : 'The previous payment attempt failed. You may try again now.'
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [consultationResult, isAr, savedData, searchParams]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setInvalidField(null);
    const form = e.currentTarget;

    // Validation
    if (!fullName.trim() || fullName.trim().length < 2) {
      setError(isAr ? 'يرجى إدخال الاسم الكامل بشكل صحيح' : 'Please enter your full name');
      setInvalidField('fullName');
      form.querySelector<HTMLInputElement>('#fullName')?.focus();
      return;
    }

    const rawDigits = phoneDigits.replace(/[^\d]/g, '');
    const cleanDigits =
      countryCode !== '+1' && rawDigits.startsWith('0') ? rawDigits.slice(1) : rawDigits;
    if (!cleanDigits || cleanDigits.length < 7) {
      setError(isAr ? 'يرجى إدخال رقم هاتف واتساب صالح' : 'Please enter a valid WhatsApp phone number');
      setInvalidField('phone');
      form.querySelector<HTMLInputElement>('#phone')?.focus();
      return;
    }

    const fullPhone = `${countryCode}${cleanDigits}`;

    setLoading(true);

    try {
      const response = await fetch('/api/consultations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone: fullPhone,
          serviceId: selectedService,
          preferredLawyerId: selectedLawyer === 'no_preference' ? null : selectedLawyer,
          preferredDate: preferredDate || null,
          locale,
          sourcePage: typeof window !== 'undefined' ? window.location.pathname + window.location.search : null,
          idempotencyKey,
          botHoneypot: botField,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(response.status === 429
          ? (isAr ? 'يرجى الانتظار قليلاً قبل المحاولة مجدداً.' : 'Please wait a moment before trying again.')
          : messages.failure);
        return;
      }

      if (
        data.payment &&
        data.payment.enabled &&
        data.payment.requirement !== 'disabled' &&
        typeof data.payment.publishableKey === 'string' &&
        data.payment.publishableKey.trim().length > 0 &&
        typeof data.recoveryToken === 'string' &&
        data.recoveryToken.length > 0
      ) {
        setConsultationResult(data);
        setPaymentData(data.payment);
        setPaymentStep(true);
        setPaymentConfirmationPending(false);
        setPendingPaymentId(null);
        setPaymentError(null);
        savePendingConsultation({
          consultationId: data.consultationId,
          reference: data.reference,
          recoveryToken: data.recoveryToken,
          paymentData: data.payment,
          serviceTitle: services.find((s) => s.id === selectedService)?.title,
          preferredDate: preferredDate || undefined,
        });
        if (typeof window !== 'undefined') {
          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.set('consultation', data.consultationId);
          window.history.replaceState({}, document.title, nextUrl.pathname + nextUrl.search);
        }
      } else {
        const savedPayload = {
          reference: data.reference,
          whatsappUrl: data.whatsappUrl,
        };
        setSavedData(savedPayload);
        try {
          sessionStorage.setItem('rma_last_consultation', JSON.stringify(savedPayload));
        } catch {}

        // Navigate synchronously after persistence instead of async window.open() so popup blockers never produce about:blank
        if (!window.location.search.includes('no_wa_redirect') && data.whatsappUrl) {
          window.location.assign(data.whatsappUrl);
        }
      }
    } catch {
      setError(messages.failure);
    } finally {
      setLoading(false);
    }
  };

  const handleCheckPaymentStatus = async () => {
    if (!consultationResult?.consultationId || !consultationResult?.recoveryToken) return;
    setPaymentProcessing(true);
    setPaymentError(null);
    const res = await verifyConsultationPaymentServer({
      consultationId: consultationResult.consultationId,
      recoveryToken: consultationResult.recoveryToken,
      paymentId: pendingPaymentId || undefined,
    });
    applyConfirmationOutcome(res, consultationResult, paymentData);
  };

  const getPaymentOptions = () => {
    const rtParam = consultationResult.recoveryToken
      ? `&rt=${encodeURIComponent(consultationResult.recoveryToken)}`
      : '';
    return {
      amount: paymentData.amountMinor,
      currency: paymentData.currency || 'SAR',
      language: locale,
      fixed_width: false,
      description: `RMA Legal Consultation ${consultationResult.reference}`,
      publishable_api_key: paymentData.publishableKey,
      callback_url: `${window.location.origin}/${locale}/consultation/callback?consultation=${encodeURIComponent(consultationResult.consultationId)}${rtParam}`,
      use_payment_intent: true,
      metadata: {
        consultationId: consultationResult.consultationId,
        reference: consultationResult.reference,
      },
      methods: paymentData.applePayEnabled ? ['creditcard', 'applepay'] : ['creditcard'],
      supported_networks: ['mada', 'visa', 'mastercard'],
      apple_pay: applePayOptions,
      on_initiating: async () => {
        try {
          setPaymentError(null);
          const checkoutRes = await fetch(
            `/api/consultations/${encodeURIComponent(consultationResult.consultationId)}/checkout`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-recovery-token': consultationResult.recoveryToken,
              },
              body: JSON.stringify({
                locale,
                reference: consultationResult.reference,
                recoveryToken: consultationResult.recoveryToken,
              }),
            }
          );
          const checkoutJson = await checkoutRes.json();
          if (checkoutRes.status === 409 && checkoutJson.alreadyPaid && checkoutJson.status?.receipt) {
            applyConfirmationOutcome(
              { outcome: 'paid', httpStatus: 200, status: checkoutJson.status },
              consultationResult,
              paymentData
            );
            return false;
          }
          if (checkoutRes.status === 409 && checkoutJson.paymentPending) {
            setPaymentConfirmationPending(true);
            setPendingPaymentId(checkoutJson.paymentId || checkoutJson.status?.paymentId || null);
            setSelectedPaymentMode('online');
            return false;
          }
          if (checkoutRes.status === 409 && checkoutJson.officeSelected && checkoutJson.status) {
            applyConfirmationOutcome(
              { outcome: 'office', httpStatus: 200, status: checkoutJson.status },
              consultationResult,
              paymentData
            );
            return false;
          }
          if (!checkoutRes.ok || !checkoutJson.paymentIntent?.client_secret) {
            setPaymentError(
              checkoutJson.error ||
                (isAr ? 'تعذر تجهيز جلسة الدفع الإلكتروني.' : 'Failed to prepare payment session.')
            );
            return false;
          }
          return {
            payment_intent: {
              id: checkoutJson.paymentIntent.id,
              client_secret: checkoutJson.paymentIntent.client_secret,
            },
          };
        } catch {
          setPaymentError(isAr ? 'تعذر التحقق قبل الدفع.' : 'Pre-payment check failed.');
          return false;
        }
      },
      on_completed: async (payment: { id: string }) => {
        setPaymentConfirmationPending(true);
        setPaymentProcessing(true);
        setPendingPaymentId(payment.id);
        setPaymentError(null);
        const res = await verifyConsultationPaymentServer({
          consultationId: consultationResult.consultationId,
          recoveryToken: consultationResult.recoveryToken,
          paymentId: payment.id,
        });
        applyConfirmationOutcome(res, consultationResult, paymentData);
      },
      on_failed: async () => {
        setPaymentConfirmationPending(true);
        setPaymentProcessing(true);
        const res = await verifyConsultationPaymentServer({
          consultationId: consultationResult.consultationId,
          recoveryToken: consultationResult.recoveryToken,
        });
        applyConfirmationOutcome(res, consultationResult, paymentData);
      },
    };
  };

  const handleChooseOffice = async () => {
    if (!consultationResult || paymentConfirmationPending || paymentProcessing) return;
    setPaymentProcessing(true);
    setPaymentError(null);
    try {
      const res = await fetch(
        `/api/consultations/${encodeURIComponent(consultationResult.consultationId)}/verify-payment`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-recovery-token': consultationResult.recoveryToken,
          },
          body: JSON.stringify({
            chosenMethod: 'office',
            recoveryToken: consultationResult.recoveryToken,
          }),
        }
      );
      const resData = await res.json().catch(() => ({}));
      if (res.status === 409 && resData.paymentPending) {
        setPaymentConfirmationPending(true);
        setSelectedPaymentMode('online');
        setPendingPaymentId(resData.status?.paymentId || null);
        return;
      }
      if (res.status === 409 && resData.alreadyPaid && resData.status) {
        applyConfirmationOutcome(
          { outcome: 'paid', httpStatus: 200, status: resData.status },
          consultationResult,
          paymentData
        );
        return;
      }
      if (!res.ok) {
        throw new Error(resData.error || 'Failed to select office payment');
      }

      setSavedData({
        reference: consultationResult.reference,
        whatsappUrl: resData.whatsappUrl || resData.status?.whatsappUrl || '',
        paid: false,
        payAtOffice: true,
        amountSar: paymentData.amountSar,
      });
      clearPendingConsultation();
      setPaymentStep(false);
    } catch (err: any) {
      setPaymentError(err.message || (isAr ? 'تعذر تسجيل خيار الدفع بالمكتب.' : 'Error recording preference.'));
    } finally {
      setPaymentProcessing(false);
    }
  };

  const copyReference = () => {
    if (savedData?.reference) {
      navigator.clipboard.writeText(savedData.reference);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 2500);
    }
  };

  // Render Saved Success State
  if (savedData) {
    return (
      <div className="bg-surface border border-gold/40 rounded-sm p-6 sm:p-10 shadow-md space-y-6 text-center max-w-xl mx-auto animate-fade-in">
        <div className="w-16 h-16 bg-signature text-gold rounded-full flex items-center justify-center mx-auto border border-gold/40 shadow-xs">
          <CheckCircle2 className="w-8 h-8" />
        </div>

        <div className="space-y-2">
          <h2 className="font-heading-ar font-bold text-2xl text-ink">
            {messages.savedHeading}
          </h2>
          <p className="text-sm text-muted leading-relaxed">
            {messages.savedMessage}
          </p>
        </div>

        {/* Reference Number Card */}
        <div className="bg-canvas border border-border rounded-sm p-4 flex items-center justify-between gap-3 text-start">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-muted block font-semibold">
              {messages.referenceLabel}
            </span>
            <span className="text-lg font-mono font-bold text-ink" dir="ltr">
              {savedData.reference}
            </span>
          </div>
          <button
            type="button"
            onClick={copyReference}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-border rounded text-xs font-semibold text-ink hover:border-gold transition-colors"
          >
            {copiedRef ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700 font-bold">
                  {isAr ? 'تم النسخ!' : 'Copied!'}
                </span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-muted" />
                <span>{isAr ? 'نسخ الرقم' : 'Copy'}</span>
              </>
            )}
          </button>
        </div>

        {/* Payment Confirmation Badge if paid */}
        {savedData.paid && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-sm text-start space-y-1.5 text-xs text-emerald-950">
            <div className="flex items-center justify-between font-bold">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                <span>{isAr ? 'تم سداد رسوم الاستشارة إلكترونياً' : 'Consultation Fee Paid Online'}</span>
              </span>
              <span className="font-mono text-sm">{savedData.amountSar} ر.س</span>
            </div>
            {savedData.paymentId && (
              <div className="text-[11px] text-emerald-800/80 font-mono" dir="ltr">
                Moyasar ID: {savedData.paymentId} ({savedData.method || 'Mada/Card'})
              </div>
            )}
          </div>
        )}

        {/* Pay at office badge */}
        {savedData.payAtOffice && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-sm text-start space-y-1 text-xs text-amber-950">
            <div className="flex items-center justify-between font-bold">
              <span className="flex items-center gap-1.5">
                <Building className="w-4 h-4 text-amber-700" />
                <span>{isAr ? 'طريقة السداد المحددة: في مقر الشركة' : 'Payment Method: At Firm Office'}</span>
              </span>
              <span className="font-mono text-sm">{savedData.amountSar} ر.س</span>
            </div>
            <p className="text-[11px] text-amber-800">
              {isAr
                ? 'يتم سداد رسوم الاستشارة عند حضورك لمقر الشركة نقداً أو عبر جهاز نقاط البيع (مدى).'
                : 'Consultation fee will be settled upon arrival at the office via Mada POS or cash.'}
            </p>
          </div>
        )}

        {/* Direct WhatsApp Call to Action Button */}
        <div className="pt-2 space-y-3">
          <a
            href={savedData.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-2.5 px-6 py-4 bg-[#25D366] hover:bg-[#20BA5A] text-white font-bold text-base rounded-sm shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-[#25D366]/40"
          >
            <MessageCircle className="w-5 h-5 fill-current" />
            <span>{messages.fallbackAction}</span>
          </a>

          <p className="text-xs text-muted leading-relaxed">
            {messages.belowButton}
          </p>
        </div>

        <div className="pt-4 border-t border-border flex items-center justify-center gap-2 text-[11px] text-muted">
          <ShieldCheck className="w-4 h-4 text-gold flex-shrink-0" />
          <span>{messages.privacyNotice}</span>
        </div>
      </div>
    );
  }

  // Render Step 2: Moyasar Payment Screen
  if (paymentStep && paymentData?.enabled && consultationResult) {
    const isOptional = paymentData.requirement === 'optional';

    return (
      <div className="max-w-xl mx-auto space-y-6 animate-fade-in text-start">
        {/* Step Indicator */}
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div className="flex items-center gap-2 text-xs font-bold text-ink">
            <span className="w-6 h-6 rounded-full bg-gold-ink text-surface flex items-center justify-center text-[11px]">
              2
            </span>
            <span>{isAr ? 'الخطوة 2: سداد رسوم الاستشارة وتأكيد الموعد' : 'Step 2: Settle Consultation Fee'}</span>
          </div>
          <button
            type="button"
            disabled={paymentConfirmationPending}
            onClick={() => {
              setPaymentStep(false);
              setPaymentError(null);
            }}
            className="text-[11px] text-muted hover:text-ink underline"
          >
            {isAr ? 'تعديل البيانات' : 'Edit details'}
          </button>
        </div>

        {/* Consultation Summary Card */}
        <div className="bg-surface border border-border rounded-sm p-5 space-y-3 shadow-xs text-xs">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <div>
              <span className="text-[11px] text-muted block">{isAr ? 'صاحب الطلب' : 'Client Name'}</span>
              <span className="font-bold text-ink text-sm">{fullName}</span>
            </div>
            <div className="text-end">
              <span className="text-[11px] text-muted block">{isAr ? 'رقم المرجع' : 'Reference'}</span>
              <span className="font-mono font-bold text-ink text-sm" dir="ltr">
                {consultationResult.reference}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-start pt-1">
            <div>
              <span className="text-[11px] text-muted block">{isAr ? 'الخدمة القانونية' : 'Legal Service'}</span>
              <span className="font-semibold text-ink">
                {services.find((s) => s.id === selectedService)?.title || (isAr ? 'استشارة عامة' : 'General')}
              </span>
            </div>
            <div>
              <span className="text-[11px] text-muted block">{isAr ? 'الموعد المفضل' : 'Preferred Date'}</span>
              <span className="font-semibold text-ink">
                {preferredDate || (isAr ? 'حسب التنسيق' : 'To be arranged')}
              </span>
            </div>
          </div>

          <div className="mt-2 p-3 bg-canvas border border-border rounded flex items-center justify-between">
            <span className="font-bold text-ink">{isAr ? 'رسوم الاستشارة القانونية' : 'Consultation Fee'}</span>
            <div className="text-end">
              <span className="font-mono font-extrabold text-base text-gold-ink">
                {paymentData.amountSar} {paymentData.currency || 'SAR'}
              </span>
            </div>
          </div>

          {paymentData.notice && (
            <p className="text-[11px] text-muted leading-relaxed pt-1">
              {paymentData.notice}
            </p>
          )}
        </div>

        {/* Payment Error if any */}
        {paymentError && (
          <div className="p-4 bg-danger/10 border border-danger/30 rounded-sm flex items-start gap-2 text-xs text-danger">
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>{paymentError}</span>
          </div>
        )}

        {/* Mode Selector if Optional */}
        {isOptional && (
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={paymentConfirmationPending || paymentProcessing}
              onClick={() => {
                if (selectedPaymentMode !== 'online') setPaymentError(null);
                setSelectedPaymentMode('online');
              }}
              className={`p-3.5 rounded border text-start transition-all cursor-pointer ${
                selectedPaymentMode === 'online'
                  ? 'border-gold bg-signature text-gold-ink font-bold shadow-xs'
                  : 'border-border bg-surface text-muted hover:border-gold/50'
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <CreditCard className="w-4 h-4 text-gold-ink" />
                <span className="text-xs">{isAr ? 'سداد إلكتروني فوري' : 'Pay Online Now'}</span>
              </div>
              <span className="text-[11px] block font-normal text-muted">
                {isAr ? 'مدى، فيزا، ماستركارد، Apple Pay' : 'Mada, Cards, Apple Pay'}
              </span>
            </button>

            <button
              type="button"
              disabled={paymentConfirmationPending || paymentProcessing}
              onClick={() => setSelectedPaymentMode('office')}
              className={`p-3.5 rounded border text-start transition-all cursor-pointer ${
                selectedPaymentMode === 'office'
                  ? 'border-gold bg-signature text-gold-ink font-bold shadow-xs'
                  : 'border-border bg-surface text-muted hover:border-gold/50'
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <Building className="w-4 h-4 text-gold-ink" />
                <span className="text-xs">{isAr ? 'السداد بمقر الشركة' : 'Pay at Office'}</span>
              </div>
              <span className="text-[11px] block font-normal text-muted">
                {isAr ? 'نقداً أو عبر نقاط البيع (مدى)' : 'Cash or Mada POS at appointment'}
              </span>
            </button>
          </div>
        )}

        {/* Online Payment Container OR Unresolved Status Check */}
        {selectedPaymentMode === 'online' && paymentConfirmationPending && (
          <div className="bg-surface border border-amber-300 rounded-sm p-6 shadow-xs space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center mx-auto border border-amber-200">
              {paymentProcessing ? <Loader2 className="w-6 h-6 animate-spin" /> : <Clock className="w-6 h-6" />}
            </div>
            <div className="space-y-1.5">
              <h3 className="font-heading-ar font-bold text-base text-ink">
                {paymentProcessing
                  ? isAr
                    ? 'جارٍ التحقق من حالة الدفع...'
                    : 'Checking payment confirmation...'
                  : isAr
                  ? 'عملية الدفع قيد التحقق'
                  : 'Payment Confirmation Pending'}
              </h3>
              <p className="text-xs text-muted leading-relaxed max-w-md mx-auto">
                {isAr
                  ? 'لم يصل تأكيد نهائي من مزود الدفع بعد. لا تقم بإجراء دفع جديد أو تبديل طريقة السداد؛ اضغط على الزر أدناه للتحقق من نفس العملية.'
                  : 'We have not received final confirmation from the payment provider yet. Do not start a second payment or switch methods; check this payment status below.'}
              </p>
              {pendingPaymentId && (
                <p className="text-[11px] font-mono text-muted" dir="ltr">
                  Payment ID: {pendingPaymentId}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={paymentProcessing}
              onClick={() => void handleCheckPaymentStatus()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-signature text-on-dark rounded-sm text-xs font-bold hover:bg-signature/90 transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${paymentProcessing ? 'animate-spin' : ''}`} />
              <span>{isAr ? 'التحقق من حالة الدفع' : 'Check payment status'}</span>
            </button>
          </div>
        )}

        {selectedPaymentMode === 'online' && !paymentConfirmationPending && (
          <div className="bg-surface border border-border rounded-sm p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <span className="font-bold text-xs text-ink flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-gold-ink" />
                <span>{isAr ? 'بوابة سداد ميسّر الآمنة (Moyasar)' : 'Secure Moyasar Payment'}</span>
              </span>
              <span className="text-[10px] text-muted">Mada / Visa / Mastercard / Apple Pay</span>
            </div>

            {paymentProcessing && (
              <div className="p-4 bg-signature border border-gold/30 rounded text-center text-xs text-gold-ink flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isAr ? 'جارٍ تأكيد السداد وإصدار الإيصال...' : 'Settling payment & generating receipt...'}</span>
              </div>
            )}

            <MoyasarForm
              key={`${consultationResult.consultationId}-${formAttemptKey}`}
              isAr={isAr}
              getOptions={getPaymentOptions}
            />

            <div className="pt-3 border-t border-border flex items-center justify-center gap-2 text-[10px] text-muted">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>
                {isAr
                  ? 'سداد مشفر وآمن 256-bit متوافق مع معايير البنك المركزي السعودي SAMA'
                  : '256-bit encrypted secure transaction conforming to SAMA & PCI-DSS'}
              </span>
            </div>
          </div>
        )}

        {/* Office Payment Confirmation */}
        {selectedPaymentMode === 'office' && !paymentConfirmationPending && (
          <div className="bg-surface border border-border rounded-sm p-6 shadow-xs space-y-4 text-center">
            <div className="w-12 h-12 bg-amber-50 text-amber-700 rounded-full flex items-center justify-center mx-auto">
              <Building className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="font-bold text-sm text-ink">
                {isAr ? 'تأكيد الحجز والدفع عند الحضور' : 'Confirm Booking & Pay at Office'}
              </h3>
              <p className="text-xs text-muted max-w-sm mx-auto leading-relaxed">
                {isAr
                  ? `سيتم تسجيل طلبك وحجز موعد الاستشارة فوراً، على أن يتم سداد الرسوم (${paymentData.amountSar} ر.س) عند الحضور لمقر الشركة.`
                  : `Your consultation request will be confirmed immediately. The fee (${paymentData.amountSar} SAR) will be settled at the office.`}
              </p>
            </div>

            <button
              type="button"
              disabled={paymentProcessing}
              onClick={handleChooseOffice}
              className="w-full py-3 bg-gold-ink text-surface rounded text-xs font-bold hover:bg-gold-ink/90 transition-colors shadow-xs disabled:opacity-60 cursor-pointer"
            >
              {paymentProcessing ? (
                <span className="flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{isAr ? 'جارٍ تسجيل الطلب...' : 'Recording booking...'}</span>
                </span>
              ) : (
                <span>{isAr ? 'تأكيد حجز الاستشارة والسداد بالمكتب' : 'Confirm Booking & Pay Later'}</span>
              )}
            </button>
          </div>
        )}
      </div>
    );
  }

  // Render Consultation Request Form
  return (
    <div className="max-w-xl mx-auto space-y-8">
      {/* Title & Introduction (No large hero) */}
      <div className="space-y-2 text-start">
        <h1 className="font-heading-ar font-bold text-3xl sm:text-4xl text-ink tracking-tight">
          {messages.title}
        </h1>
        <p className="text-sm sm:text-base text-muted leading-relaxed">
          {messages.explanation}
        </p>
      </div>

      {/* Inline Error Notice */}
      {error && !invalidField && (
        <div id="consultation-form-error" role="alert" className="p-4 bg-danger/10 border border-danger/30 rounded-sm flex items-start gap-3 text-xs text-danger">
          <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <div className="space-y-1">
            <span className="font-bold block">{messages.failure}</span>
            <span>{error}</span>
          </div>
        </div>
      )}

      {/* Form Container */}
      <form noValidate onSubmit={handleSubmit} className="bg-surface border border-border rounded-sm p-6 sm:p-8 shadow-xs hover:border-gold/50 transition-colors space-y-6">
        {/* Anti-spam honeypot (hidden from human visitors) */}
        <div className="hidden" aria-hidden="true">
          <input
            id="consultation-honeypot"
            aria-label="Leave this field empty"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={botField}
            onChange={(e) => setBotField(e.target.value)}
          />
        </div>

        {/* 1. Full Name (Required) */}
        <div className="space-y-2">
          <label htmlFor="fullName" className="block text-xs font-semibold text-ink">
            {messages.fullName} <span className="text-danger">*</span>
          </label>
          <div className="relative">
            <input
              id="fullName"
              aria-invalid={invalidField === 'fullName' || undefined}
              aria-describedby={invalidField === 'fullName' ? 'fullName-error' : undefined}
              name="fullName"
              type="text"
              required
              maxLength={100}
              placeholder={messages.fullNamePlaceholder}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-4 py-3 bg-canvas border border-border rounded-sm text-sm text-ink placeholder-muted/50 focus:outline-none focus:border-gold transition-colors"
            />
            <User className="w-4 h-4 text-muted absolute end-3.5 top-3.5 pointer-events-none" />
          </div>
          {invalidField === 'fullName' && error && (
            <p id="fullName-error" role="alert" className="text-xs font-semibold text-danger">{error}</p>
          )}
        </div>

        {/* 2. WhatsApp Number (Required, with country code selector) */}
        <div className="space-y-2">
          <label htmlFor="phone" className="block text-xs font-semibold text-ink">
            {messages.phone} <span className="text-danger">*</span>
          </label>
          <div className="flex gap-2" dir="ltr">
            {/* Custom Country Calling Code Selector */}
            <div className="relative flex-shrink-0" ref={countryDropdownRef}>
              <button
                type="button"
                onClick={() => setCountryOpen(!countryOpen)}
                className="h-full px-3.5 py-3 bg-canvas border border-border rounded-sm text-xs font-mono text-ink flex items-center justify-between gap-2 hover:border-gold transition-colors focus:outline-none focus:border-gold min-w-[108px] sm:min-w-[120px]"
                aria-haspopup="listbox"
                aria-expanded={countryOpen}
                aria-label={isAr ? 'رمز الاتصال الدولي' : 'Country Calling Code'}
              >
                <span className="flex items-center gap-1.5" dir="ltr">
                  <span className="text-base leading-none select-none">{activeCountry.flag}</span>
                  <span className="font-semibold text-ink text-xs">{activeCountry.code}</span>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-muted transition-transform duration-200 ${
                    countryOpen ? 'rotate-180 text-gold' : ''
                  }`}
                />
              </button>

              <input type="hidden" name="countryCode" value={countryCode} />

              {countryOpen && (
                <div
                  className="absolute top-full start-0 mt-1.5 w-60 sm:w-64 max-h-60 overflow-y-auto bg-surface border border-border rounded-sm shadow-xl z-50 py-1 divide-y divide-border/40"
                  role="listbox"
                >
                  {COUNTRY_CODES.map((c) => (
                    <button
                      key={c.code}
                      type="button"
                      role="option"
                      aria-selected={c.code === countryCode}
                      onClick={() => {
                        setCountryCode(c.code);
                        setCountryOpen(false);
                      }}
                      className={`w-full px-3.5 py-2.5 text-xs flex items-center justify-between hover:bg-canvas text-start transition-colors ${
                        c.code === countryCode
                          ? 'bg-gold/10 font-bold text-gold-ink'
                          : 'text-ink'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="text-base select-none">{c.flag}</span>
                        <span className="truncate">{isAr ? c.nameAr : c.nameEn}</span>
                      </span>
                      <span
                        className="font-mono text-muted text-[11px] ps-2 flex-shrink-0"
                        dir="ltr"
                      >
                        {c.code}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* National Digits */}
            <div className="relative flex-1">
              <input
                id="phone"
                aria-invalid={invalidField === 'phone' || undefined}
                aria-describedby={invalidField === 'phone' ? 'phone-error' : undefined}
                name="phone"
                type="tel"
                inputMode="tel"
                required
                placeholder={messages.phonePlaceholder}
                value={phoneDigits}
                onChange={(e) => setPhoneDigits(e.target.value)}
                className="w-full px-4 py-3 bg-canvas border border-border rounded-sm text-sm font-mono text-ink placeholder-muted/50 focus:outline-none focus:border-gold transition-colors"
              />
              <Phone className="w-4 h-4 text-muted absolute end-3.5 top-3.5 pointer-events-none" />
            </div>
          </div>
          {invalidField === 'phone' && error && (
            <p id="phone-error" role="alert" className="text-xs font-semibold text-danger">{error}</p>
          )}
          <span className="text-[11px] text-muted block">
            {isAr ? 'سيتم استخدام هذا الرقم لمتابعة ترتيب الموعد عبر واتساب.' : 'Used to arrange your consultation time directly on WhatsApp.'}
          </span>
        </div>

        {/* 3. Service Needed (Required) */}
        <div className="space-y-2">
          <label htmlFor="service" className="hidden md:block text-xs font-semibold text-ink">
            {messages.service} <span className="text-danger">*</span>
          </label>
          <select
            id="service"
            name="service"
            value={selectedService}
            onChange={(e) => setSelectedService(e.target.value)}
            className="hidden md:block w-full px-4 py-3 bg-canvas border border-border rounded-sm text-sm text-ink focus:outline-none focus:border-gold cursor-pointer"
          >
            {serviceOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.optionText}
              </option>
            ))}
          </select>

          <label
            id="service-mobile-label"
            htmlFor="service-mobile-trigger"
            className="block md:hidden text-xs font-semibold text-ink"
          >
            {messages.service} <span className="text-danger">*</span>
          </label>
          <div className="md:hidden">
            <button
              ref={serviceTriggerRef}
              id="service-mobile-trigger"
              type="button"
              onClick={() => {
                setServiceSearch('');
                setServiceSheetOpen(true);
              }}
              aria-haspopup="dialog"
              aria-expanded={serviceSheetOpen}
              aria-controls={serviceSheetOpen ? 'service-picker-sheet' : undefined}
              aria-labelledby="service-mobile-label service-mobile-value"
              className="w-full min-h-[44px] px-4 py-3 bg-canvas border border-border rounded-sm text-sm text-ink focus:outline-none focus:border-gold hover:border-gold transition-colors cursor-pointer flex items-center justify-between gap-3 text-start"
            >
              <span
                id="service-mobile-value"
                className="min-w-0 flex-1 whitespace-normal break-words leading-snug"
              >
                {activeServiceOption.title}
              </span>
              <ChevronDown className="w-4 h-4 text-muted flex-shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 4. Optional Details Accordion */}
        <div className="border border-border/70 rounded-sm overflow-hidden">
          <button
            type="button"
            onClick={() => setIsOptionalOpen(!isOptionalOpen)}
            className="w-full px-4 py-3 bg-canvas hover:bg-canvas/80 flex items-center justify-between text-xs font-bold text-ink transition-colors"
            aria-expanded={isOptionalOpen}
          >
            <div className="flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-gold" />
              <span>{messages.optionalSection}</span>
              {selectedLawyer !== 'no_preference' && (
                <span className="text-[10px] bg-signature text-gold px-1.5 py-0.5 rounded">
                  {isAr ? 'تم تحديد محامٍ' : 'Lawyer Selected'}
                </span>
              )}
            </div>
            {isOptionalOpen ? (
              <ChevronUp className="w-4 h-4 text-muted" />
            ) : (
              <ChevronDown className="w-4 h-4 text-muted" />
            )}
          </button>

          {isOptionalOpen && (
            <div className="p-4 sm:p-5 bg-surface space-y-4 border-t border-border/70 animate-fade-in">
              {/* Preferred Lawyer */}
              <div className="space-y-2">
                <label htmlFor="lawyer" className="block text-xs font-semibold text-ink">
                  {messages.lawyer}
                </label>
                <select
                  id="lawyer"
                  name="lawyer"
                  value={selectedLawyer}
                  onChange={(e) => setSelectedLawyer(e.target.value)}
                  className="w-full px-4 py-2.5 bg-canvas border border-border rounded-sm text-xs text-ink focus:outline-none focus:border-gold cursor-pointer"
                >
                  <option value="no_preference">
                    {messages.defaultLawyer}
                  </option>
                  {lawyers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} — {l.title}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-muted block">
                  {isAr ? 'تفضيل مبدئي يخضع لجدول التفرغ، ويتم اعتماده بعد التحقق من الفريق.' : 'Initial preference subject to lawyer availability.'}
                </span>
              </div>

              {/* Preferred Day */}
              <div className="space-y-2">
                <label htmlFor="preferredDay" className="block text-xs font-semibold text-ink">
                  {messages.preferredDay}
                </label>
                <div
                  className="relative flex items-center cursor-pointer"
                  dir="ltr"
                  onClick={() => {
                    try {
                      dateInputRef.current?.showPicker();
                    } catch {
                      dateInputRef.current?.focus();
                    }
                  }}
                >
                  <input
                    ref={dateInputRef}
                    id="preferredDay"
                    name="preferredDay"
                    type="date"
                    min={minDate}
                    value={preferredDate}
                    onChange={(e) => setPreferredDate(e.target.value)}
                    className="w-full ps-3.5 pe-10 py-2.5 bg-canvas border border-border rounded-sm text-xs font-mono text-ink focus:outline-none focus:border-gold cursor-pointer"
                  />
                  <Calendar className="w-4 h-4 text-gold absolute end-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
                <span className="text-[11px] text-muted block">
                  {isAr ? 'تفضيل اليوم فقط، ولا يُعد حجزاً نهائياً حتى يتم الاتفاق مع فريق العمل.' : 'Date preference only; exact appointment time is agreed with staff.'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* 5. Submit Action Button */}
        <div className="space-y-3 pt-2">
          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2.5 px-6 py-4 bg-signature text-on-dark rounded-sm text-sm font-bold hover:bg-signature/95 transition-all shadow-sm disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-gold/50"
          >
            {loading ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin text-gold" />
                <span>{messages.saving}</span>
              </>
            ) : (
              <>
                <MessageCircle className="w-5 h-5 text-gold" />
                <span>{messages.submit}</span>
              </>
            )}
          </button>

          <p className="text-xs text-muted text-center leading-relaxed">
            {messages.belowButton}
          </p>
        </div>

        {/* Privacy Note */}
        <div className="pt-4 border-t border-border/60 flex items-center justify-center gap-2 text-[11px] text-muted">
          <ShieldCheck className="w-3.5 h-3.5 text-gold flex-shrink-0" />
          <span>{messages.privacyNotice}</span>
        </div>
      </form>

      {serviceSheetOpen &&
        typeof document !== 'undefined' &&
        !savedData &&
        !(paymentStep && paymentData) &&
        createPortal(
          <div
            dir={isAr ? 'rtl' : 'ltr'}
            style={
              sheetViewport
                ? { top: `${sheetViewport.top}px`, height: `${sheetViewport.height}px` }
                : undefined
            }
            className="fixed inset-0 z-50 md:hidden flex items-end justify-center bg-ink/50 backdrop-blur-[1px] overscroll-contain"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                closeServiceSheet(true);
              }
            }}
          >
            <div
              ref={serviceSheetRef}
              id="service-picker-sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="service-sheet-title"
              tabIndex={-1}
              style={{
                maxHeight: sheetViewport
                  ? `${Math.max(220, Math.floor(sheetViewport.height * 0.9))}px`
                  : '85dvh',
              }}
              className="w-full max-w-lg bg-surface border-t border-x border-border rounded-t-xl shadow-2xl flex flex-col overflow-hidden focus:outline-none"
            >
              <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-border bg-surface">
                <h2 id="service-sheet-title" className="text-sm font-bold text-ink leading-snug">
                  {messages.service}
                </h2>
                <button
                  type="button"
                  onClick={() => closeServiceSheet(true)}
                  className="min-h-[44px] min-w-[44px] px-3 inline-flex items-center justify-center gap-1.5 rounded-sm border border-border bg-canvas text-xs font-semibold text-ink hover:border-gold hover:text-gold-ink transition-colors focus:outline-none focus:border-gold shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{isAr ? 'إغلاق' : 'Close'}</span>
                </button>
              </div>

              <div className="shrink-0 px-4 py-3 border-b border-border/70 bg-surface">
                <label htmlFor="service-sheet-search" className="sr-only">
                  {isAr ? 'ابحث في الخدمات القانونية' : 'Search legal services'}
                </label>
                <div className="relative flex items-center">
                  <Search
                    className="w-4 h-4 text-muted absolute start-3.5 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="service-sheet-search"
                    type="search"
                    enterKeyHint="search"
                    value={serviceSearch}
                    onChange={(e) => {
                      setServiceSearch(e.target.value);
                      if (serviceListRef.current) {
                        serviceListRef.current.scrollTop = 0;
                      }
                    }}
                    placeholder={isAr ? 'ابحث عن خدمة...' : 'Search services...'}
                    className="w-full min-h-[44px] ps-10 pe-11 py-2.5 bg-canvas border border-border rounded-sm text-sm text-ink placeholder-muted/60 focus:outline-none focus:border-gold transition-colors [&::-webkit-search-cancel-button]:appearance-none"
                  />
                  {serviceSearch && (
                    <button
                      type="button"
                      onClick={() => setServiceSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute end-1 min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-muted hover:text-ink rounded-sm focus:outline-none focus:border-gold cursor-pointer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              <div
                ref={serviceListRef}
                role="listbox"
                aria-labelledby="service-sheet-title"
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain divide-y divide-border/50 px-2 py-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              >
                {filteredServiceOptions.length === 0 ? (
                  <div className="px-4 py-8 text-center">
                    <p className="text-sm text-muted">
                      {isAr ? 'لا توجد خدمات مطابقة لبحثك.' : 'No matching legal services found.'}
                    </p>
                  </div>
                ) : (
                  filteredServiceOptions.map((option) => {
                    const isSelected = option.id === selectedService;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => handleSelectServiceOption(option.id)}
                        className={`w-full min-h-[44px] px-3.5 py-3 rounded-sm text-sm text-start flex items-center justify-between gap-3 transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-gold/50 ${
                          isSelected
                            ? 'bg-gold/10 font-bold text-gold-ink'
                            : 'text-ink hover:bg-canvas'
                        }`}
                      >
                        <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
                          {option.title}
                        </span>
                        {isSelected && (
                          <Check className="w-4 h-4 text-gold-ink shrink-0" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
