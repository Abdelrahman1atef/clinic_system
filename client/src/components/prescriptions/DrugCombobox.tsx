import { useTranslation } from 'react-i18next';
import { drugCatalogApi, type Drug } from '../../api/drug-catalog';
import { Combobox, cn } from '../ui';

export interface DrugComboboxProps {
  /** A catalogue entry was picked (RX6: its defaults fill the line). */
  onPick: (drug: Drug) => void;
  /** *Add "…" as a typed drug* — a line typed by hand (checked by nobody: info "not checked"). */
  onTyped?: (name: string) => void;
  disabled?: boolean;
}

/**
 * 053 (MVP v1.51 §28 RX13): the drug picker — the clinic's ten most used on focus (one click from an open panel), a folded
 * search of English and Arabic names and brands as you type, the generic name in Latin with its strength and form, the Arabic
 * name after it. Controlled drugs are never offered (RX12: the hint says where they are prescribed).
 */
export function DrugCombobox({ onPick, onTyped, disabled }: DrugComboboxProps) {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language.startsWith('ar');
  return (
    <div className="space-y-ds-1">
      <Combobox<Drug>
        name="prescription-drug"
        label={t('prescriptions.panel.add_drug')}
        placeholder={t('prescriptions.panel.search_drug')}
        minChars={0}
        disabled={disabled}
        loadOptions={(query) => (query.trim() ? drugCatalogApi.search(query.trim()) : drugCatalogApi.mostUsed())}
        getKey={(drug) => drug.id}
        renderOption={(drug, active) => (
          <span className={cn('flex flex-wrap items-baseline gap-x-ds-2', active && 'font-semibold')}>
            <span dir="ltr">{`${drug.generic_name} ${drug.strength}`}</span>
            <span className="text-sm text-text-secondary">{t(`prescriptions.forms.${drug.form}`)}</span>
            {arabic && drug.generic_name_ar && <span className="text-sm text-text-secondary">{drug.generic_name_ar}</span>}
          </span>
        )}
        onSelect={onPick}
        footer={(query) => (onTyped && query.trim() ? { label: t('prescriptions.panel.typed_option', { name: query.trim() }), onSelect: () => onTyped(query.trim()) } : null)}
        emptyLabel={t('prescriptions.panel.no_match')}
      />
      <p className="text-sm text-text-secondary">{t('prescriptions.panel.controlled_hint')}</p>
    </div>
  );
}

export default DrugCombobox;
