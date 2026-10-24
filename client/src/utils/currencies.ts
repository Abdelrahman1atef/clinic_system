/**
 * Owner 2026-10-23 (MVP v1.37 §12 rule 34): the currencies a clinic may choose — every ISO 4217 code the browser knows (the
 * server checks against the same Intl list), the ones clinics here use first, each named in the reader's language.
 */
export const COMMON_CURRENCIES = ['SAR', 'EGP', 'USD', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'JOD', 'EUR', 'GBP'] as const;

const ALL: readonly string[] = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : [...COMMON_CURRENCIES];

/** `EGP` → "Egyptian Pound (EGP)" / "جنيه مصري (EGP)". */
export const currencyLabel = (code: string, language: string) => {
  let name: string | undefined;
  try {
    name = new Intl.DisplayNames([language], { type: 'currency' }).of(code);
  } catch {
    name = undefined;
  }
  return name && name !== code ? `${name} (${code})` : code;
};

/** Select options: the common currencies, then every other one by its name — `current` is kept even if unknown. */
export const currencyOptions = (language: string, groups: { common: string; all: string }, current?: string) => {
  const common = COMMON_CURRENCIES.map((code) => ({ value: code, label: currencyLabel(code, language), group: groups.common }));
  const rest = ALL.filter((code) => !(COMMON_CURRENCIES as readonly string[]).includes(code))
    .map((code) => ({ value: code, label: currencyLabel(code, language), group: groups.all }))
    .sort((a, b) => a.label.localeCompare(b.label, language));
  const options = [...common, ...rest];
  return current && !options.some((o) => o.value === current) ? [{ value: current, label: current, group: groups.common }, ...options] : options;
};
