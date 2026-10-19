import { COUNTRY_PHONE } from './phone';

/**
 * 031 (MVP v1.26 §26 G21, research R11): the countries a clinic can sign up from — the ones whose phone numbers the
 * system already understands (`shared/phone.ts`) — with the defaults a self-service clinic starts with: currency, time
 * zone and interface language. A sign-up from any other country is refused.
 */
export interface OperatingCountry {
  code: string;
  currency: string;
  timezone: string;
  locale: 'ar' | 'en';
}

export const OPERATING_COUNTRIES: Readonly<Record<string, OperatingCountry>> = {
  SA: { code: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'ar' },
  AE: { code: 'AE', currency: 'AED', timezone: 'Asia/Dubai', locale: 'ar' },
  KW: { code: 'KW', currency: 'KWD', timezone: 'Asia/Kuwait', locale: 'ar' },
  QA: { code: 'QA', currency: 'QAR', timezone: 'Asia/Qatar', locale: 'ar' },
  BH: { code: 'BH', currency: 'BHD', timezone: 'Asia/Bahrain', locale: 'ar' },
  OM: { code: 'OM', currency: 'OMR', timezone: 'Asia/Muscat', locale: 'ar' },
  EG: { code: 'EG', currency: 'EGP', timezone: 'Africa/Cairo', locale: 'ar' },
  JO: { code: 'JO', currency: 'JOD', timezone: 'Asia/Amman', locale: 'ar' },
};

export const OPERATING_COUNTRY_CODES = Object.keys(OPERATING_COUNTRIES);

export const isOperatingCountry = (code: unknown): code is string => typeof code === 'string' && code.toUpperCase() in OPERATING_COUNTRIES;

export const operatingCountry = (code: string): OperatingCountry | undefined => OPERATING_COUNTRIES[code.toUpperCase()];

/** Every operating country has a dial plan (and the reverse) — checked by the test, kept here for readers. */
export const dialPlanCountries = () => Object.keys(COUNTRY_PHONE);
