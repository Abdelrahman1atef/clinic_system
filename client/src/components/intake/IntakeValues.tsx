import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Intake } from '../../api/intake';
import { useFormatTime } from '../../utils/time';
import { formatIntakeNumber, pressureText, valueWithUnit, type IntakeFieldName } from './intake';
import { dateLocale } from '../../utils/date';

export interface IntakeValuesProps {
  intake: Intake;
}

const SINGLE_FIELDS: readonly IntakeFieldName[] = ['pulse', 'respiratory_rate', 'temperature', 'oxygen_saturation'];
const BODY_FIELDS: readonly IntakeFieldName[] = ['weight', 'height'];

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * contracts/ui.md §2 — the recorded intake as a compact definition list: one item per recorded value with its unit,
 * the body-mass index, the note, and who recorded and last changed it. Values that were not recorded are not listed.
 */
export function IntakeValues({ intake }: IntakeValuesProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const language = i18n.language;

  const stamp = (iso: string) => {
    const d = new Date(iso);
    return `${d.toLocaleDateString(dateLocale(language))} ${fmt(`${pad(d.getHours())}:${pad(d.getMinutes())}`)}`;
  };

  const items: { key: string; label: string; value: ReactNode; wide?: boolean }[] = [];
  if (intake.systolic !== null || intake.diastolic !== null) {
    items.push({
      key: 'blood_pressure',
      label: t('intake.fields.blood_pressure'),
      value: (
        <>
          <span dir="ltr">{pressureText(intake.systolic, intake.diastolic, language)}</span> {t('intake.units.mmhg')}
        </>
      ),
    });
  }
  for (const field of SINGLE_FIELDS) {
    const value = intake[field];
    if (value !== null) items.push({ key: field, label: t(`intake.fields.${field}`), value: valueWithUnit(field, value, t, language) });
  }
  if (intake.blood_glucose !== null) {
    const mark = intake.glucose_timing ? ` · ${t(`intake.glucose_timing.${intake.glucose_timing}`)}` : '';
    items.push({ key: 'blood_glucose', label: t('intake.fields.blood_glucose'), value: `${valueWithUnit('blood_glucose', intake.blood_glucose, t, language)}${mark}` });
  }
  for (const field of BODY_FIELDS) {
    const value = intake[field];
    if (value !== null) items.push({ key: field, label: t(`intake.fields.${field}`), value: valueWithUnit(field, value, t, language) });
  }
  items.push({
    key: 'bmi',
    label: t('intake.bmi'),
    value: intake.bmi !== null ? formatIntakeNumber(intake.bmi, language) : <span className="text-text-secondary">{t('intake.bmi_missing')}</span>,
  });
  if (intake.notes) items.push({ key: 'notes', label: t('intake.fields.notes'), value: intake.notes, wide: true });

  return (
    <div className="space-y-ds-3">
      <dl className="grid grid-cols-2 gap-x-ds-4 gap-y-ds-3 md:grid-cols-3">
        {items.map((item) => (
          <div key={item.key} className={item.wide ? 'col-span-2 min-w-0 md:col-span-3' : 'min-w-0'}>
            <dt className="text-[12px] font-semibold uppercase tracking-wide text-text-secondary">{item.label}</dt>
            <dd className="mt-1 break-words text-md text-text">{item.value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-ds-1 text-sm text-text-secondary">
        <p>{t('intake.recorded_by', { name: intake.recorded_by.name, time: stamp(intake.created_at) })}</p>
        {intake.updated_by && <p>{t('intake.updated_by', { name: intake.updated_by.name, time: stamp(intake.updated_at) })}</p>}
      </div>
    </div>
  );
}

export default IntakeValues;
