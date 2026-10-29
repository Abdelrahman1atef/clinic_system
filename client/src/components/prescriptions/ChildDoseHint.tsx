import { useTranslation } from 'react-i18next';
import { Baby, Scale } from 'lucide-react';
import type { Dosing } from '../../api/prescriptions';
import { dateLocale } from '../../utils/date';
import { Button, Input } from '../ui';
import { dosedByWeight } from './dose';
import { amount } from './labels';
import { weightDoseOf, type LineDraft } from './lines';

export interface ChildDoseHintProps {
  line: LineDraft;
  dosing: Dosing;
  disabled?: boolean;
  /** *Use weight dose* / a new mg/kg: the line's dose, unit and mg/kg. */
  onApply: (patch: Partial<LineDraft>) => void;
  /** *Record weight*: the visit's intake (020) — the hint comes back with the new weight. */
  onRecordWeight?: () => void;
}

/**
 * 053 phase 1b (MVP v1.51 §28 RX14): a child's line of a drug dosed by weight — the intake weight of the last 30 days and its day,
 * the mg/kg (the entry's starting one until changed), the dose it gives (mL rounded to 0.5, capped at the adult single dose) and
 * *Use weight dose*; without a recent weight, *Record weight*. Nothing for an adult or a drug not dosed by weight.
 */
export function ChildDoseHint({ line, dosing, disabled, onApply, onRecordWeight }: ChildDoseHintProps) {
  const { t, i18n } = useTranslation();
  if (!dosing.child || !line.limits || !dosedByWeight(line.limits)) return null;

  if (!dosing.weight_fresh || dosing.weight_kg === null) {
    return (
      <div data-testid="child-dose-hint" data-state="no-weight" className="flex flex-wrap items-center gap-ds-2 rounded-md border border-warning bg-warning-bg p-ds-2 text-sm text-warning-text">
        <Scale className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{dosing.weight_kg === null ? t('prescriptions.child.no_weight') : t('prescriptions.child.old_weight', { days: dosing.weight_age_days ?? 0 })}</span>
        {onRecordWeight && (
          <Button size="sm" variant="secondary" className="ms-auto" disabled={disabled} onClick={onRecordWeight}>
            {t('prescriptions.child.record_weight')}
          </Button>
        )}
      </div>
    );
  }

  const computed = weightDoseOf(line, dosing);
  const day = dosing.weight_on ? new Date(`${dosing.weight_on}T00:00:00`).toLocaleDateString(dateLocale(i18n.language)) : '';
  const applied = !!computed && Number(line.dose) === computed.dose && line.dose_unit === computed.dose_unit;
  return (
    <div data-testid="child-dose-hint" data-state="weight" className="flex flex-wrap items-end gap-ds-3 rounded-md border border-info bg-info-bg p-ds-2 text-sm text-info-text">
      <Baby className="mb-ds-2 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="w-28">
        <Input
          name={`rx-${line.key}-mg_per_kg`}
          type="number"
          dir="ltr"
          inputMode="decimal"
          min={0}
          step="any"
          label={t('prescriptions.child.mg_per_kg')}
          value={line.mg_per_kg || (computed ? String(computed.mg_per_kg) : '')}
          disabled={disabled}
          onChange={(e) => onApply({ mg_per_kg: e.target.value })}
        />
      </div>
      <p className="min-w-0 flex-1 pb-ds-2">
        {t('prescriptions.child.weight', { kg: amount(dosing.weight_kg), date: day })}
        {computed && (
          <>
            {' · '}
            {t('prescriptions.child.dose', { mg: amount(computed.mg), dose: amount(computed.dose), unit: t(`prescriptions.units.${computed.dose_unit}`) })}
            {computed.capped && ` · ${t('prescriptions.child.capped')}`}
          </>
        )}
      </p>
      {computed && !applied && (
        <Button
          size="sm"
          variant="secondary"
          className="mb-ds-1"
          disabled={disabled}
          onClick={() => onApply({ dose: String(computed.dose), dose_unit: computed.dose_unit, mg_per_kg: String(computed.mg_per_kg) })}
        >
          {t('prescriptions.child.use_dose')}
        </Button>
      )}
    </div>
  );
}

export default ChildDoseHint;
