import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Chip, Combobox, FormField } from '../ui';
import { countryName, searchCountries, type Country } from '../../utils/countries';

export interface CountryFieldProps {
  name: string;
  label: string;
  /** ISO 3166-1 alpha-2 code, or '' for none. */
  value: string;
  onChange: (code: string) => void;
  error?: string;
}

/**
 * 021 US18 (FR-115; contracts/ui.md §11): the nationality — a search over the country list in English and Arabic (by
 * code or either name); the chosen country is shown as a chip that removes it.
 */
export function CountryField({ name, label, value, onChange, error }: CountryFieldProps) {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language.startsWith('ar');
  const chosen = value ? countryName(value, arabic) : '';

  return (
    <div className="space-y-ds-2">
      <Combobox<Country>
        name={name}
        label={label}
        placeholder={chosen || t('countries.search')}
        minChars={0}
        loadOptions={(query) => Promise.resolve(searchCountries(query, arabic))}
        getKey={(country) => country.code}
        renderOption={(country) => (
          <span className="flex items-baseline justify-between gap-ds-3">
            <span>{arabic ? country.name_ar : country.name}</span>
            <span className="text-sm text-text-secondary">
              <span lang={arabic ? 'en' : 'ar'}>{arabic ? country.name : country.name_ar}</span>
              <span dir="ltr" className="ms-ds-2 tabular-nums">{country.code}</span>
            </span>
          </span>
        )}
        onSelect={(country) => onChange(country.code)}
        emptyLabel={t('countries.none')}
      />
      {value && (
        <Chip aria-label={t('countries.clear', { name: chosen })} onClick={() => onChange('')}>
          {chosen}
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </Chip>
      )}
      {error && <FormField error={error}>{null}</FormField>}
    </div>
  );
}

export default CountryField;
