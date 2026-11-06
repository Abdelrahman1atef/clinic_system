import type { TimeFormat } from '../preferences/store';

/** The pure part of `utils/time` (no hooks, no preferences store): the PDF reports and the export harness import this. */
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

