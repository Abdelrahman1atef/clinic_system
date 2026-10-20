/**
 * Audit 2026-10-19 (A13-03): the locale every date and time on screen is formatted with. A bare Saudi Arabic locale
 * takes the region's CLDR default calendar — Umm al-Qura (Hijri) in many browsers — while the product is Gregorian
 * throughout (date inputs, reports; decision 023 R2 "Hijri — rejected"). Arabic therefore pins the Gregorian calendar
 * (Arabic-Indic digits, as before); English reads day-month-year (en-GB). Numbers and money keep their own locales.
 */
export const dateLocale = (language: string): string => (language.startsWith('ar') ? 'ar-SA-u-ca-gregory' : 'en-GB');
