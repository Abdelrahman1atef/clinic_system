import type { LimitKey, UpgradeHint } from '../../api/plan';

const MB = 1024 * 1024;

/** Whole numbers for counts; megabytes or gigabytes for stored bytes (the server words its refusals the same way). */
export const formatLimitValue = (key: LimitKey, value: number): string => {
  if (key !== 'storage_bytes') return String(value);
  return value >= 1024 * MB ? `${Math.round((value / (1024 * MB)) * 10) / 10} GB` : `${Math.round((value / MB) * 10) / 10} MB`;
};

/** The share of the limit used, 0–100 (an unlimited or zero limit has none). */
export const percentUsed = (used: number, allowed: number | null): number | null => (allowed === null || allowed <= 0 ? null : Math.min(100, Math.round((used / allowed) * 100)));

/** `ok` below 80 %, `near` from 80 %, `reached` at 100 % (colours: the console and this page share the thresholds). */
export type LimitState = 'ok' | 'near' | 'reached';
export const limitState = (used: number, allowed: number | null): LimitState => {
  if (allowed === null) return 'ok';
  if (used >= allowed) return 'reached';
  return allowed > 0 && used / allowed >= 0.8 ? 'near' : 'ok';
};

/** The contact points that are set, as one line (phone · WhatsApp · e-mail). */
export const contactLine = (hint: Partial<UpgradeHint> | null | undefined): string =>
  [hint?.phone, hint?.whatsapp, hint?.email].filter((v): v is string => typeof v === 'string' && v.length > 0).join(' · ');
