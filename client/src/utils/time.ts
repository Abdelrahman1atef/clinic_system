import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { usePreference, type TimeFormat } from '../preferences/store';

/**
 * Time-of-day display. Storage, the API and all logic stay `HH:mm` 24-hour; only what the user reads changes
 * (per-user `time_format` preference, default 12-hour).
 */
export interface MeridiemLabels {
  am: string;
  pm: string;
}

const HHMM = /^(\d{1,2}):(\d{2})/;

/** `15:30` → `3:30 PM` (12h) or `15:30` (24h). Anything that is not HH:mm is returned unchanged. */
export const formatTime = (hhmm: string | null | undefined, format: TimeFormat, labels: MeridiemLabels = { am: 'AM', pm: 'PM' }): string => {
  if (!hhmm) return '';
  const m = HHMM.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  const min = m[2];
  if (h > 23 || Number(min) > 59) return hhmm;
  if (format === '24h') return `${String(h).padStart(2, '0')}:${min}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${min} ${h < 12 ? labels.am : labels.pm}`;
};

/** `formatTime` bound to the signed-in user's preference and the current language. */
export const useFormatTime = () => {
  const { t } = useTranslation();
  const format = usePreference('time_format');
  const am = t('common.am');
  const pm = t('common.pm');
  return useCallback((hhmm: string | null | undefined) => formatTime(hhmm, format, { am, pm }), [format, am, pm]);
};

/** `09:00–17:00` as `9:00 AM–5:00 PM`. */
export const useFormatRange = () => {
  const fmt = useFormatTime();
  return useCallback((from: string, to: string) => `${fmt(from)}–${fmt(to)}`, [fmt]);
};
