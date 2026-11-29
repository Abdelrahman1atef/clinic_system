import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { foldSearchText } from './arabic';
import { Chip } from './Chip';
import { Combobox } from './Combobox';

export interface ChipListInputProps {
  name: string;
  label: string;
  value: readonly string[];
  onChange: (next: string[]) => void;
  /** Suggestions offered on focus and while typing (already-chosen ones are left out). */
  options: readonly string[];
  placeholder?: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
}

/** Free text keeps the existing normalization. Catalogue selections keep their stored spelling. */
const clean = (text: string) => text.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * 017 follow-up: a list field filled by picking. Suggestions come from `options`; anything typed can be added as
 * its own entry. Chosen entries show as chips that remove on click — no comma-separated typing.
 */
export function ChipListInput({ name, label, value, onChange, options, placeholder, hint, error, disabled }: ChipListInputProps) {
  const { t } = useTranslation();
  const chosen = new Set(value.map(foldSearchText));

  const add = (text: string) => {
    const entry = text.trim();
    if (!entry || chosen.has(foldSearchText(entry))) return;
    onChange([...value, entry]);
  };

  // Live walk 2026-10-20: text left in the field (Enter pressed while the list was loading, or simply not picked) was
  // dropped on save — a typed allergy lost without a word. Leaving the field keeps it, as *Add "…"* would.
  const keepTyped = (text: string) => {
    add(clean(text));
    return true;
  };

  const loadOptions = async (query: string) => {
    const term = foldSearchText(query);
    return options.filter((o) => !chosen.has(foldSearchText(o)) && (!term || foldSearchText(o).includes(term))).slice(0, 20);
  };

  return (
    <div className="space-y-ds-2">
      <Combobox<string>
        name={name}
        label={label}
        placeholder={placeholder}
        minChars={0}
        disabled={disabled}
        loadOptions={loadOptions}
        getKey={(o) => o}
        renderOption={(o) => o}
        onSelect={add}
        onLeave={keepTyped}
        footer={(query) => {
          const entry = clean(query);
          return entry && !chosen.has(foldSearchText(entry)) ? { label: t('chip_list.add', { text: entry }), onSelect: () => add(entry) } : null;
        }}
      />
      {hint && !error && <p className="text-sm text-text-secondary">{hint}</p>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-ds-2" aria-label={label}>
          {value.map((item) => (
            <li key={item}>
              <Chip pressed disabled={disabled} aria-label={t('chip_list.remove', { text: item })} onClick={() => onChange(value.filter((v) => v !== item))}>
                {item}
                <X className="h-3 w-3" aria-hidden="true" />
              </Chip>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default ChipListInput;
