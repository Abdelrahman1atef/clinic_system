import { COUNTRY_PHONE } from './phone';

/**
 * 031 (MVP v1.26 §26 G21, research R11): the countries a clinic can sign up from — the ones whose phone numbers the
 * system already understands (`shared/phone.ts`) — with the defaults a self-service clinic starts with: currency, time
 * zone and interface language. A sign-up from any other country is refused.
 *
 * Audit FIN-07 (decision D16): each country also carries the VAT a new clinic there starts with - the country's standard rate, and the citizen exemption only
 * where it exists (Saudi Arabia: the State bears the VAT of private healthcare for citizens). It is a starting point: the Owner confirms it in Billing settings
 * before the first invoice is issued (feature 049), and nothing here changes a clinic that already exists.
 */
export interface OperatingCountry {
  code: string;
  currency: string;
  timezone: string;
  locale: 'ar' | 'en';
  /** The standard VAT rate in percent a new clinic starts with (Kuwait and Qatar have no VAT: 0). */
  vat_rate: number;
  /** Whether a new clinic starts with the citizen exemption of rule 12 switched on. */
  vat_exempt_citizens: boolean;
}

export const OPERATING_COUNTRIES: Readonly<Record<string, OperatingCountry>> = {
  SA: { code: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'ar', vat_rate: 15, vat_exempt_citizens: true },
  AE: { code: 'AE', currency: 'AED', timezone: 'Asia/Dubai', locale: 'ar', vat_rate: 5, vat_exempt_citizens: false },
  KW: { code: 'KW', currency: 'KWD', timezone: 'Asia/Kuwait', locale: 'ar', vat_rate: 0, vat_exempt_citizens: false },
  QA: { code: 'QA', currency: 'QAR', timezone: 'Asia/Qatar', locale: 'ar', vat_rate: 0, vat_exempt_citizens: false },
  BH: { code: 'BH', currency: 'BHD', timezone: 'Asia/Bahrain', locale: 'ar', vat_rate: 10, vat_exempt_citizens: false },
  OM: { code: 'OM', currency: 'OMR', timezone: 'Asia/Muscat', locale: 'ar', vat_rate: 5, vat_exempt_citizens: false },
  EG: { code: 'EG', currency: 'EGP', timezone: 'Africa/Cairo', locale: 'ar', vat_rate: 14, vat_exempt_citizens: false },
  JO: { code: 'JO', currency: 'JOD', timezone: 'Asia/Amman', locale: 'ar', vat_rate: 16, vat_exempt_citizens: false },
};

export const OPERATING_COUNTRY_CODES = Object.keys(OPERATING_COUNTRIES);

export const isOperatingCountry = (code: unknown): code is string => typeof code === 'string' && code.toUpperCase() in OPERATING_COUNTRIES;

export const operatingCountry = (code: string): OperatingCountry | undefined => OPERATING_COUNTRIES[code.toUpperCase()];

/** The VAT columns a new clinic in this country starts with; nothing for a country outside the list (the column defaults stand). */
export const vatDefaultsFor = (code: string): { vat_rate: number; vat_exempt_citizens: boolean } | Record<string, never> => {
  const country = operatingCountry(code);
  return country ? { vat_rate: country.vat_rate, vat_exempt_citizens: country.vat_exempt_citizens } : {};
};

/** Every operating country has a dial plan (and the reverse) — checked by the test, kept here for readers. */
export const dialPlanCountries = () => Object.keys(COUNTRY_PHONE);
