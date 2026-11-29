/**
 * Formats raw payment gateway method codes (e.g. "CREDITCARD", "mada", "applepay")
 * into user-friendly bilingual display labels.
 */
export function formatPaymentMethodLabel(
  method: string | null | undefined,
  locale: string = 'ar'
): string {
  const isAr = locale !== 'en';
  const normalized = String(method || '')
    .trim()
    .toLowerCase();

  switch (normalized) {
    case 'creditcard':
    case 'card':
    case 'credit_card':
    case 'visa':
    case 'mastercard':
      return isAr ? 'بطاقة ائتمانية' : 'Credit Card';
    case 'mada':
      return isAr ? 'بطاقة مدى' : 'Mada';
    case 'applepay':
    case 'apple_pay':
      return 'Apple Pay';
    case 'moyasar':
    case 'online':
      return isAr ? 'دفع إلكتروني (ميسّر)' : 'Online Payment (Moyasar)';
    case 'office':
    case 'office_cash':
      return isAr ? 'سداد مكتبي / نقدي' : 'Office / Cash';
    case 'office_transfer':
      return isAr ? 'تحويل بنكي' : 'Bank Transfer';
    case 'waived':
      return isAr ? 'معفى' : 'Waived';
    default:
      return isAr ? 'دفع إلكتروني' : 'Electronic Payment';
  }
}
