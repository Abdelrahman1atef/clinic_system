import type { LimitKey } from '../../api/plans';

const MB = 1024 * 1024;

/** A limit or a use for display: whole numbers, megabytes / gigabytes for stored bytes, `unlimitedLabel` for `null`. */
export const formatLimit = (key: LimitKey, value: number | null, number: Intl.NumberFormat, unlimitedLabel: string): string => {
  if (value === null) return unlimitedLabel;
  if (key !== 'storage_bytes') return number.format(value);
  return value >= 1024 * MB ? `${number.format(Math.round((value / (1024 * MB)) * 10) / 10)} GB` : `${number.format(Math.round((value / MB) * 10) / 10)} MB`;
};

/** `near` from 80 %, `reached` at 100 % — the same thresholds the clinic's own page uses. */
export const limitState = (used: number, allowed: number | null): 'ok' | 'near' | 'reached' => {
  if (allowed === null) return 'ok';
  if (used >= allowed) return 'reached';
  return allowed > 0 && used / allowed >= 0.8 ? 'near' : 'ok';
};
