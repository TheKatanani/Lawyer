'use client';

import React, { useEffect, useRef, useState } from 'react';

const assets = 'https://cdn.jsdelivr.net/npm/moyasar-payment-form@2.3.1/dist';

export const applePayOptions = {
  country: 'SA',
  label: 'Riyadh Alzahrani Law Firm',
  validate_merchant_url: 'https://api.moyasar.com/v1/applepay/initiate',
};

declare global {
  interface Window {
    Moyasar?: { init(options: Record<string, unknown>): void };
  }
}

let loading: Promise<void> | undefined;
let failedDownloads = 0;

// Share an in-flight download, but never cache a failed load across attempts.
function loadSdk() {
  if (typeof window.Moyasar?.init === 'function') return Promise.resolve();
  if (loading) return loading;

  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const timer = window.setTimeout(() => finish(false), 15000);
    function finish(ok: boolean) {
      window.clearTimeout(timer);
      script.onload = script.onerror = null;
      if (ok) {
        resolve();
      } else {
        failedDownloads++;
        script.remove();
        reject(new Error('Moyasar SDK unavailable'));
      }
    }
    // Removing a timed-out script does not cancel its request. A fresh URL
    // keeps a manual retry from joining that same stalled download.
    const suffix = failedDownloads ? `?retry=${failedDownloads}` : '';
    script.src = `${assets}/moyasar.umd.min.js${suffix}`;
    script.onload = () => finish(typeof window.Moyasar?.init === 'function');
    script.onerror = () => finish(false);
    document.head.appendChild(script);
  }).finally(() => {
    loading = undefined;
  });
  return loading;
}

interface MoyasarFormProps {
  isAr: boolean;
  getOptions: () => Record<string, unknown>;
}

export function MoyasarForm({ isAr, getOptions }: MoyasarFormProps) {
  const host = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const options = useRef(getOptions);

  // Parent updates (including checkout errors) must not recreate a live form.
  useEffect(() => {
    options.current = getOptions;
  }, [getOptions]);

  useEffect(() => {
    let cancelled = false;
    const element = host.current!;
    loadSdk().then(() => {
      if (cancelled) return;
      window.Moyasar!.init({ ...options.current(), element });
      // MPF 2.3.1 renders synchronously and may render a configuration
      // warning instead of throwing. Both screens require the card input.
      if (!element.querySelector('input[autocomplete="cc-number"]')) {
        throw new Error('Moyasar card form missing');
      }
      setStatus('ready');
    }).catch(() => {
      if (!cancelled) setStatus('failed');
    });

    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <>
      <link rel="stylesheet" href={`${assets}/moyasar.css`} />
      {status === 'loading' && (
        <p role="status" className="py-8 text-center text-sm text-muted">
          {isAr ? 'جارٍ تحميل نموذج الدفع...' : 'Loading payment form…'}
        </p>
      )}
      {status === 'failed' ? (
        <div role="alert" className="space-y-3 text-sm text-danger">
          <p>{isAr ? 'تعذّر تحميل نموذج الدفع. يرجى إعادة تحميل النموذج.' : 'The payment form could not load. Please try loading it again.'}</p>
          <button
            type="button"
            className="rounded-sm bg-signature px-4 py-2 font-semibold text-on-dark"
            onClick={() => {
              setStatus('loading');
              setAttempt((value) => value + 1);
            }}
          >
            {isAr ? 'إعادة تحميل نموذج الدفع' : 'Retry loading form'}
          </button>
        </div>
      ) : (
        <div key={attempt} ref={host} className="mysr-form-container w-full" />
      )}
    </>
  );
}
