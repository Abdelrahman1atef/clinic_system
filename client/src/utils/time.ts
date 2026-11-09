import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { usePreference } from '../preferences/store';

/**
 * Time-of-day display. Storage, the API and all logic stay `HH:mm` 24-hour; only what the user reads changes
 * (per-user `time_format` preference, default 12-hour).
 */
export { formatTime, type MeridiemLabels } from './formatTime';
import { formatTime } from './formatTime';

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
