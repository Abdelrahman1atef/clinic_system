import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import { DRUG_ROUTES, type Dosing } from '../../api/prescriptions';
import { DOSE_FREQUENCIES, DOSE_UNITS, DRUG_FORMS, QUANTITY_UNITS } from './dose';
import { changeLine, type LineDraft } from './lines';
import { Badge, Button, Checkbox, Input, Select } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { ChildDoseHint } from './ChildDoseHint';

export interface ItemRowProps {
  line: LineDraft;
  position: number;
  /** The print language: its directions field comes first. */
  language: 'ar' | 'en';
  disabled?: boolean;
  /** Field errors of this line from the server (`items[i].dose` → `dose`). */
  errors?: Record<string, string>;
  onChange: (line: LineDraft) => void;
  onRemove: () => void;
  /** Phase 1b (RX14): the visit's child dosing (age, weight) — a child's weight-dosed line shows its hint. */
  dosing?: Dosing | null;
  /** Phase 1b (RX14): *Record weight* — the visit's intake. */
  onRecordWeight?: () => void;
}

/**
 * 053 (MVP v1.51 §28 RX6): one line of a draft — the drug (Latin generic name, strength, form; a typed drug's name, form and
 * strength are fields), dose and unit, how often, days (none for a single dose), when needed with its reason, the quantity
 * (following the regimen until changed), directions in both languages with the clinic's ready sentences (040), and *Allow
 * substitution*. Phase 1b (RX14): a child's line dosed by weight carries the weight-dose hint.
 */
export function ItemRow({ line, position, language, disabled, errors = {}, onChange, onRemove, dosing, onRecordWeight }: ItemRowProps) {
  const { t } = useTranslation();
  const set = (patch: Partial<LineDraft>) => onChange(changeLine(line, patch));
  const id = (field: string) => `rx-${line.key}-${field}`;
  const typed = !line.drug_catalog_item_id;
  const directions = (lang: 'ar' | 'en') => (
    <SuggestedTextarea
      key={lang}
      suggestions="prescription_instructions"
      name={id(`instructions_${lang}`)}
      label={t(`prescriptions.item.instructions_${lang}`)}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      value={lang === 'ar' ? line.instructions_ar : line.instructions_en}
      maxLength={300}
      rows={1}
      disabled={disabled}
      onValueChange={(value) => set(lang === 'ar' ? { instructions_ar: value } : { instructions_en: value })}
    />
  );

  return (
    <li data-testid="prescription-item" data-position={position} className="space-y-ds-3 border-b border-border py-ds-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-ds-2">
        <span className="text-md font-semibold text-text tabular-nums">{position}.</span>
        {typed ? (
          <Badge variant="neutral">{t('prescriptions.item.typed')}</Badge>
        ) : (
          <>
            <span className="text-md font-semibold text-text" dir="ltr">{`${line.generic_name} ${line.strength}`}</span>
            <span className="text-sm text-text-secondary">{line.form ? t(`prescriptions.forms.${line.form}`) : ''}</span>
            {line.generic_name_ar && <span className="text-sm text-text-secondary">{line.generic_name_ar}</span>}
          </>
        )}
        {!disabled && (
          <Button variant="ghost" size="sm" className="ms-auto hover:text-danger" iconOnly aria-label={t('prescriptions.item.remove', { position })} onClick={onRemove}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>

      {typed && (
        <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-3">
          <Input name={id('generic_name')} dir="ltr" label={t('prescriptions.item.generic_name')} value={line.generic_name} maxLength={150} error={errors.generic_name} disabled={disabled} onChange={(e) => set({ generic_name: e.target.value })} />
          <Select
            name={id('form')}
            label={t('prescriptions.item.form')}
            value={line.form}
            error={errors.form}
            disabled={disabled}
            placeholder={t('prescriptions.item.choose')}
            options={DRUG_FORMS.map((f) => ({ value: f, label: t(`prescriptions.forms.${f}`) }))}
            onChange={(e) => set({ form: e.target.value as LineDraft['form'] })}
          />
          <Input name={id('strength')} dir="ltr" label={t('prescriptions.item.strength')} value={line.strength} maxLength={60} disabled={disabled} onChange={(e) => set({ strength: e.target.value })} />
          <Select
            name={id('route')}
            label={t('prescriptions.item.route')}
            value={line.route}
            disabled={disabled}
            options={DRUG_ROUTES.map((r) => ({ value: r, label: t(`prescriptions.routes.${r}`) }))}
            onChange={(e) => set({ route: e.target.value as LineDraft['route'] })}
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-ds-3 md:grid-cols-4">
        <Input name={id('dose')} type="number" dir="ltr" inputMode="decimal" min={0} step="any" label={t('prescriptions.item.dose')} value={line.dose} error={errors.dose} disabled={disabled} onChange={(e) => set({ dose: e.target.value })} />
        <Select
          name={id('dose_unit')}
          label={t('prescriptions.item.dose_unit')}
          value={line.dose_unit}
          error={errors.dose_unit}
          disabled={disabled}
          placeholder={t('prescriptions.item.choose')}
          options={DOSE_UNITS.map((u) => ({ value: u, label: t(`prescriptions.units.${u}`) }))}
          onChange={(e) => set({ dose_unit: e.target.value as LineDraft['dose_unit'] })}
        />
        <Select
          name={id('frequency')}
          label={t('prescriptions.item.frequency')}
          value={line.frequency}
          error={errors.frequency}
          disabled={disabled}
          placeholder={t('prescriptions.item.choose')}
          options={DOSE_FREQUENCIES.map((f) => ({ value: f, label: t(`prescriptions.frequencies.${f}`) }))}
          onChange={(e) => set({ frequency: e.target.value as LineDraft['frequency'] })}
        />
        {line.frequency !== 'stat' && (
          <Input
            name={id('duration_days')}
            type="number"
            dir="ltr"
            inputMode="numeric"
            min={1}
            max={90}
            step={1}
            label={t('prescriptions.item.duration_days')}
            value={line.duration_days}
            error={errors.duration_days}
            disabled={disabled}
            onChange={(e) => set({ duration_days: e.target.value })}
          />
        )}
        <Input name={id('quantity')} type="number" dir="ltr" inputMode="decimal" min={0} step="any" label={t('prescriptions.item.quantity')} value={line.quantity} disabled={disabled} onChange={(e) => set({ quantity: e.target.value })} />
        <Select
          name={id('quantity_unit')}
          label={t('prescriptions.item.quantity_unit')}
          value={line.quantity_unit}
          disabled={disabled}
          placeholder={t('prescriptions.item.choose')}
          options={QUANTITY_UNITS.map((u) => ({ value: u, label: t(`prescriptions.quantity_units.${u}`) }))}
          onChange={(e) => set({ quantity_unit: e.target.value as LineDraft['quantity_unit'] })}
        />
      </div>

      {dosing && <ChildDoseHint line={line} dosing={dosing} disabled={disabled} onApply={set} onRecordWeight={onRecordWeight} />}

      <div className="flex flex-wrap items-end gap-ds-4">
        <Checkbox name={id('prn')} label={t('prescriptions.item.prn')} checked={line.prn} disabled={disabled} onChange={(e) => set({ prn: e.target.checked })} />
        {line.prn && (
          <div className="min-w-[200px] flex-1">
            <Input name={id('prn_reason')} label={t('prescriptions.item.prn_reason')} value={line.prn_reason} maxLength={120} error={errors.prn_reason} disabled={disabled} onChange={(e) => set({ prn_reason: e.target.value })} />
          </div>
        )}
        <Checkbox
          name={id('substitution_allowed')}
          label={t('prescriptions.item.substitution_allowed')}
          checked={line.substitution_allowed}
          disabled={disabled}
          onChange={(e) => set({ substitution_allowed: e.target.checked })}
        />
      </div>

      <div className="grid grid-cols-1 gap-ds-3 md:grid-cols-2">{(language === 'ar' ? (['ar', 'en'] as const) : (['en', 'ar'] as const)).map(directions)}</div>
    </li>
  );
}

export default ItemRow;
