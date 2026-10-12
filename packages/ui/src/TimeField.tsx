import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from './cn';
import { describedBy, errorId, hintId } from './FormField';
import { Select, type SelectOption } from './Select';
import { useUiPreferences, type TimeFormat } from './UiPreferencesProvider';

export interface TimeFieldProps {
  label?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  id?: string;
  name?: string;
  /** `HH:mm` (24-hour) or '' when empty — whatever the display format is. */
  value: string;
  /**
   * Emits `HH:mm` (24-hour). Emits '' until every part is chosen, so a half-filled field never yields a wrong time
   * (the caller's own required/validation handling sees "empty", exactly as with an empty native time input).
   */
  onChange: (value: string) => void;
  /** Minute granularity of the drop-down. A minute already in `value` that is off-step is added as an extra option. */
  step?: number;
  className?: string;
}

interface Parts {
  hour: string;
  minute: string;
  period: string;
}

const EMPTY: Parts = { hour: '', minute: '', period: '' };
const pad = (n: number) => String(n).padStart(2, '0');
const HHMM = /^(\d{1,2}):(\d{2})/;

const split = (value: string, format: TimeFormat): Parts => {
  const m = HHMM.exec(value);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return EMPTY;
  const h = Number(m[1]);
  if (format === '24h') return { hour: pad(h), minute: m[2], period: '' };
  return { hour: String(h % 12 === 0 ? 12 : h % 12), minute: m[2], period: h < 12 ? 'am' : 'pm' };
};

const join = (p: Parts, format: TimeFormat): string => {
  if (!p.hour || !p.minute || (format === '12h' && !p.period)) return '';
  const h = Number(p.hour);
  return `${pad(format === '24h' ? h : (h % 12) + (p.period === 'pm' ? 12 : 0))}:${p.minute}`;
};

/**
 * Design-system time-of-day input built from kit Selects (hour, minute, AM/PM). Shows 12-hour or 24-hour parts by the
 * user's `time_format` preference; the value and the API stay `HH:mm`. The digit group is `dir="ltr"` so hour → minute →
 * period reads the same in Arabic; the label, hint and error follow the document direction.
 */
export const TimeField = ({ label, hint, error, required, disabled, id, name, value, onChange, step = 5, className }: TimeFieldProps) => {
  const { t } = useTranslation();
  const { timeFormat: format } = useUiPreferences();
  const generated = useId();
  const fieldId = id ?? name ?? generated;
  const labelId = `${fieldId}-label`;

  // Parts chosen so far while the value is still '' (incomplete). Dropped when the format flips or the caller resets.
  const [draft, setDraft] = useState<{ format: TimeFormat; parts: Parts }>({ format, parts: EMPTY });
  const lastEmitted = useRef(value);
  useEffect(() => {
    if (value === '' && lastEmitted.current !== '') {
      lastEmitted.current = '';
      setDraft({ format, parts: EMPTY });
    }
  }, [value, format]);

  const parts = value ? split(value, format) : draft.format === format ? draft.parts : EMPTY;

  const update = (patch: Partial<Parts>) => {
    const next = { ...parts, ...patch };
    setDraft({ format, parts: next });
    const out = join(next, format);
    lastEmitted.current = out;
    if (out !== value) onChange(out);
  };

  const hourOptions: SelectOption[] =
    format === '24h'
      ? Array.from({ length: 24 }, (_, h) => ({ value: pad(h), label: pad(h) }))
      : Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
  const minuteValues = Array.from({ length: Math.ceil(60 / step) }, (_, i) => i * step).filter((m) => m < 60).map(pad);
  if (parts.minute && !minuteValues.includes(parts.minute)) minuteValues.push(parts.minute);
  const minuteOptions: SelectOption[] = minuteValues.sort().map((m) => ({ value: m, label: m }));
  const periodOptions: SelectOption[] = [
    { value: 'am', label: t('common.am') },
    { value: 'pm', label: t('common.pm') },
  ];

  const shared = { disabled, required, placeholder: '—', 'aria-describedby': describedBy(fieldId, hint, error), 'aria-invalid': error ? true : undefined } as const;
  const cell = 'min-w-0 flex-1';

  return (
    <div className={cn('w-full', className)}>
      {label && (
        <span id={labelId} className="mb-[6px] block text-sm font-semibold text-text">
          {label}
          {required && (
            <span className="text-danger ms-1" aria-hidden="true">
              *
            </span>
          )}
        </span>
      )}
      <div role="group" aria-labelledby={label ? labelId : undefined} aria-invalid={error ? true : undefined} aria-describedby={describedBy(fieldId, hint, error)} dir="ltr" className="flex gap-ds-2">
        <div className={cell}>
          <Select {...shared} id={`${fieldId}-hour`} name={name ? `${name}_hour` : undefined} aria-label={t('common.hour')} options={hourOptions} value={parts.hour} onChange={(e) => update({ hour: e.target.value })} />
        </div>
        <div className={cell}>
          <Select {...shared} id={`${fieldId}-minute`} name={name ? `${name}_minute` : undefined} aria-label={t('common.minute')} options={minuteOptions} value={parts.minute} onChange={(e) => update({ minute: e.target.value })} />
        </div>
        {format === '12h' && (
          <div className={cell}>
            <Select {...shared} id={`${fieldId}-period`} name={name ? `${name}_period` : undefined} aria-label={t('common.period')} options={periodOptions} value={parts.period} onChange={(e) => update({ period: e.target.value })} />
          </div>
        )}
      </div>
      {hint && (
        <p id={hintId(fieldId)} className="mt-1 text-[12px] text-text-secondary">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId(fieldId)} className="mt-1 text-[12px] font-medium text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};
