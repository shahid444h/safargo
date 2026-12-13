import { CountryCode, parsePhoneNumberFromString } from 'libphonenumber-js';

export interface CountryOption {
  code: CountryCode;
  name: string;
  nameAr: string;
  dialCode: string;
  flag: string;
  samplePlaceholder: string;
}

// India (+91) is the default operating country for SafarGo (can be switched anytime).
export const DEFAULT_COUNTRY: CountryOption = {
  code: 'IN',
  name: 'India',
  nameAr: 'الهند',
  dialCode: '+91',
  flag: '🇮🇳',
  samplePlaceholder: '98765 43210',
};

export const COUNTRY_OPTIONS: CountryOption[] = [
  DEFAULT_COUNTRY,
  { code: 'SA', name: 'Saudi Arabia', nameAr: 'المملكة العربية السعودية', dialCode: '+966', flag: '🇸🇦', samplePlaceholder: '50 123 4567' },
  { code: 'AE', name: 'United Arab Emirates', nameAr: 'الإمارات', dialCode: '+971', flag: '🇦🇪', samplePlaceholder: '50 123 4567' },
  { code: 'KW', name: 'Kuwait', nameAr: 'الكويت', dialCode: '+965', flag: '🇰🇼', samplePlaceholder: '5001 2345' },
  { code: 'QA', name: 'Qatar', nameAr: 'قطر', dialCode: '+974', flag: '🇶🇦', samplePlaceholder: '3312 3456' },
  { code: 'BH', name: 'Bahrain', nameAr: 'البحرين', dialCode: '+973', flag: '🇧🇭', samplePlaceholder: '3600 1234' },
  { code: 'OM', name: 'Oman', nameAr: 'عمان', dialCode: '+968', flag: '🇴🇲', samplePlaceholder: '9212 3456' },
  { code: 'EG', name: 'Egypt', nameAr: 'مصر', dialCode: '+20', flag: '🇪🇬', samplePlaceholder: '100 123 4567' },
  { code: 'JO', name: 'Jordan', nameAr: 'الأردن', dialCode: '+962', flag: '🇯🇴', samplePlaceholder: '7 9012 3456' },
  { code: 'PK', name: 'Pakistan', nameAr: 'باكستان', dialCode: '+92', flag: '🇵🇰', samplePlaceholder: '300 1234567' },
  { code: 'BD', name: 'Bangladesh', nameAr: 'بنغلاديش', dialCode: '+880', flag: '🇧🇩', samplePlaceholder: '1712 345678' },
  { code: 'ID', name: 'Indonesia', nameAr: 'إندونيسيا', dialCode: '+62', flag: '🇮🇩', samplePlaceholder: '812 3456 7890' },
  { code: 'MY', name: 'Malaysia', nameAr: 'ماليزيا', dialCode: '+60', flag: '🇲🇾', samplePlaceholder: '12 345 6789' },
  { code: 'PH', name: 'Philippines', nameAr: 'الفلبين', dialCode: '+63', flag: '🇵🇭', samplePlaceholder: '917 123 4567' },
  { code: 'TR', name: 'Turkey', nameAr: 'تركيا', dialCode: '+90', flag: '🇹🇷', samplePlaceholder: '532 123 4567' },
  { code: 'GB', name: 'United Kingdom', nameAr: 'المملكة المتحدة', dialCode: '+44', flag: '🇬🇧', samplePlaceholder: '7700 900077' },
  { code: 'US', name: 'United States', nameAr: 'الولايات المتحدة', dialCode: '+1', flag: '🇺🇸', samplePlaceholder: '202 555 0143' },
  { code: 'DE', name: 'Germany', nameAr: 'ألمانيا', dialCode: '+49', flag: '🇩🇪', samplePlaceholder: '151 23456789' },
  { code: 'FR', name: 'France', nameAr: 'فرنسا', dialCode: '+33', flag: '🇫🇷', samplePlaceholder: '6 12 34 56 78' },
  { code: 'MA', name: 'Morocco', nameAr: 'المغرب', dialCode: '+212', flag: '🇲🇦', samplePlaceholder: '612 345678' },
  { code: 'TN', name: 'Tunisia', nameAr: 'تونس', dialCode: '+216', flag: '🇹🇳', samplePlaceholder: '20 123 456' },
  { code: 'SD', name: 'Sudan', nameAr: 'السودان', dialCode: '+249', flag: '🇸🇩', samplePlaceholder: '91 234 5678' },
  { code: 'YE', name: 'Yemen', nameAr: 'اليمن', dialCode: '+967', flag: '🇾🇪', samplePlaceholder: '711 234 567' },
];

export function stripLeadingDialCode(raw: string, dialCode: string): string {
  const trimmed = raw.trim();
  const numericDial = dialCode.replace(/\D/g, '');
  if (trimmed.startsWith(dialCode)) {
    return trimmed.slice(dialCode.length).trim();
  }
  if (trimmed.startsWith(`00${numericDial}`)) {
    return trimmed.slice(2 + numericDial.length).trim();
  }
  return trimmed;
}

export function validatePhoneInput(
  rawLocalOrIntl: string,
  country: CountryOption
): { valid: boolean; e164: string; formatted: string } {
  const cleanedLocal = stripLeadingDialCode(rawLocalOrIntl, country.dialCode);
  const candidate = cleanedLocal.startsWith('+')
    ? cleanedLocal
    : `${country.dialCode}${cleanedLocal.replace(/^0+/, '')}`;
  const parsed =
    parsePhoneNumberFromString(cleanedLocal, country.code) ||
    parsePhoneNumberFromString(candidate, country.code);

  if (parsed && parsed.isValid()) {
    return {
      valid: true,
      e164: parsed.number,
      formatted: parsed.formatInternational(),
    };
  }
  return {
    valid: false,
    e164: '',
    formatted: rawLocalOrIntl,
  };
}
